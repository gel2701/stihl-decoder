/**
 * src/serial/SerialVerificationPipeline.js
 *
 * Wave 9F — Machine Identity Protection & Controlled Serial Verification Pipeline.
 *
 * Guarantees:
 *  - Purchase date / purchase year is NEVER treated as build year / manufacturing date.
 *  - Purchase proof is NEVER treated as official STIHL serial verification.
 *  - Raw invoice/receipt text is strictly rejected from central field observations.
 *  - Duplicate observations are prevented via deterministic serial_hash + target key.
 *  - Model/serial conflicts against official anchors or other observations are flagged as CONFLICTING_EVIDENCE.
 *  - Promotion to OFFICIAL_STIHL_VERIFIED is only allowed from explicitly authorized official STIHL sources
 *    (no automated scraping, login bypass, or CAPTCHA bypass).
 */

import crypto from 'node:crypto';
import { decodeStihlCode } from '../decoder.js';
import { buildSearchableIdentities, normalizeSearchQuery } from '../globalModelSearch.js';

export const SERIAL_PIPELINE_STATUSES = Object.freeze({
  USER_REPORTED: 'USER_REPORTED',
  PURCHASE_DOCUMENT_REPORTED: 'PURCHASE_DOCUMENT_REPORTED',
  NEEDS_VERIFICATION: 'NEEDS_VERIFICATION',
  OFFICIAL_STIHL_VERIFIED: 'OFFICIAL_STIHL_VERIFIED',
  CONFLICTING_EVIDENCE: 'CONFLICTING_EVIDENCE'
});

export const VALID_OBSERVATION_SOURCES = new Set([
  'TYPEPLATE',
  'MODEL_STICKER',
  'OWNER_MANUAL',
  'PURCHASE_DOCUMENT',
  'OWNER_KNOWLEDGE',
  'OTHER'
]);

export const AUTHORIZED_OFFICIAL_STIHL_SOURCES = new Set([
  'MY_STIHL_OFFICIAL',
  'STIHL_DEALER_PORTAL',
  'STIHL_OFFICIAL_LOOKUP',
  'STIHL_PARTNER_EXPORT',
  'OFFICIAL_STIHL_SERIAL_REGISTRY'
]);

const FORBIDDEN_RAW_TEXT_KEYS = [
  'rawText',
  'raw_text',
  'rawInvoiceText',
  'raw_invoice_text',
  'receiptText',
  'receipt_text',
  'documentText',
  'document_text',
  'ocrText',
  'ocr_text',
  'originalFile',
  'fileContent'
];

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this?.lastID, changes: this?.changes ?? 0 });
    });
  });
}

export function maskSerialSafe(serial = '') {
  const clean = String(serial || '').replace(/[^a-zA-Z0-9]/g, '');
  if (!clean) return null;
  if (clean.length <= 3) return '•••';
  return `${clean.slice(0, 1)}${'•'.repeat(Math.max(3, clean.length - 4))}${clean.slice(-3)}`;
}

export function normalizePurchaseDate(rawDate) {
  if (rawDate == null || rawDate === '') return null;
  const s = String(rawDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const yr = Number(s.slice(0, 4));
  const currentYr = new Date().getFullYear() + 1;
  if (!Number.isInteger(yr) || yr < 1970 || yr > currentYr) return null;
  return s;
}

export function normalizeYear(rawYear) {
  if (rawYear == null || rawYear === '') return null;
  const yr = Number(rawYear);
  const currentYr = new Date().getFullYear() + 1;
  if (!Number.isInteger(yr) || yr < 1950 || yr > currentYr) return null;
  return yr;
}

export function sanitizeConfirmedSpecs(rawSpecs) {
  if (!rawSpecs || typeof rawSpecs !== 'object' || Array.isArray(rawSpecs)) return null;
  const ALLOWED = new Set([
    'variant',
    'engine_technology',
    'displacement_cc',
    'bar_length_cm',
    'chain_pitch',
    'battery_system',
    'dealer_country'
  ]);
  const out = {};
  for (const [k, v] of Object.entries(rawSpecs)) {
    if (!ALLOWED.has(k) || v == null) continue;
    const cleanVal = String(v).trim().slice(0, 80);
    if (cleanVal) out[k] = cleanVal;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeModelSlugToken(slugOrName = '') {
  return String(slugOrName || '')
    .trim()
    .toLowerCase()
    .replace(/^stihl[-_\s]+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function findOfficialAnchor(officialAnchors, cleanSerial) {
  if (!officialAnchors || !cleanSerial) return null;
  if (Array.isArray(officialAnchors)) {
    const found = officialAnchors.find((a) => a && String(a.serial_number || a.serialNumber || '').replace(/[^a-zA-Z0-9]/g, '') === cleanSerial);
    if (!found) return null;
    return {
      model: found.model_name || found.officialProductName || found.model || found.canonical_model_id || null,
      canonical_model_id: found.canonical_model_id || found.canonicalModelId || null
    };
  }
  if (typeof officialAnchors === 'object') {
    const found = officialAnchors[cleanSerial];
    if (!found) return null;
    return {
      model: found.model_name || found.officialProductName || found.model || found.canonical_model_id || null,
      canonical_model_id: found.canonical_model_id || found.canonicalModelId || null
    };
  }
  return null;
}

/**
 * Ensures new Wave 9F schema columns exist on field_observations and repairs any historical
 * observations where purchase proof mistakenly supplied build_year_estimate or official status
 * without an authorized STIHL source. Never deletes valid historical observations.
 */
export async function ensureAndReconcileFieldObservations(db, officialAnchors = null) {
  if (!db) return { migrated: false, correctedRows: 0 };

  let existingCols = new Set();
  try {
    const colRows = await dbAll(db, `PRAGMA table_info(field_observations);`);
    existingCols = new Set(colRows.map((c) => c.name));
  } catch {
    return { migrated: false, correctedRows: 0 };
  }

  const requiredCols = [
    ['purchase_date', 'TEXT'],
    ['purchase_year', 'INTEGER'],
    ['build_year_estimate', 'INTEGER'],
    ['confirmed_specs_json', 'TEXT'],
    ['pipeline_status', 'TEXT'],
    ['conflict_reason', 'TEXT'],
    ['official_source', 'TEXT'],
    ['updated_at', 'TEXT']
  ];

  for (const [colName, colType] of requiredCols) {
    if (!existingCols.has(colName)) {
      try {
        await dbRun(db, `ALTER TABLE field_observations ADD COLUMN ${colName} ${colType};`);
      } catch {
        // Ignore if added concurrently
      }
    }
  }

  let correctedRows = 0;
  try {
    const rows = await dbAll(db, `
      SELECT observation_id, serial_normalized, serial_hash, matched_model_slug,
             user_reported_model_normalized, observation_source, verification_status,
             pipeline_status, purchase_date, purchase_year, build_year_estimate,
             official_source, review_status_note
      FROM field_observations
    `);

    for (const row of rows) {
      let needsUpdate = false;
      let nextPipelineStatus = row.pipeline_status || null;
      let nextVerificationStatus = row.verification_status;
      let nextBuildYear = row.build_year_estimate;
      let nextPurchaseYear = row.purchase_year;
      let nextOfficialSource = row.official_source || null;
      let nextConflictReason = null;
      let nextNote = row.review_status_note || null;

      // 1. Protect against PURCHASE_DOCUMENT misusing build_year_estimate as build year
      if (row.observation_source === 'PURCHASE_DOCUMENT' && row.build_year_estimate != null) {
        if (nextPurchaseYear == null) {
          nextPurchaseYear = row.build_year_estimate;
        }
        nextBuildYear = null;
        nextNote = nextNote
          ? `${nextNote} | Wave9F_reconciled_purchase_year_decoupled`
          : 'Wave9F_reconciled_purchase_year_decoupled';
        needsUpdate = true;
      }

      // 2. Prevent self-certified or receipt-elevated OFFICIAL_STIHL_VERIFIED without authorized source
      const isFalselyPromoted = (
        row.verification_status === SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED ||
        row.pipeline_status === SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED ||
        row.verification_status === 'PROMOTED'
      ) && !AUTHORIZED_OFFICIAL_STIHL_SOURCES.has(String(row.official_source || '').toUpperCase());

      if (isFalselyPromoted) {
        nextPipelineStatus = row.observation_source === 'PURCHASE_DOCUMENT'
          ? SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED
          : SERIAL_PIPELINE_STATUSES.NEEDS_VERIFICATION;
        nextVerificationStatus = nextPipelineStatus;
        nextOfficialSource = null;
        nextNote = nextNote
          ? `${nextNote} | Wave9F_downgraded_missing_official_source`
          : 'Wave9F_downgraded_missing_official_source';
        needsUpdate = true;
      }

      // 3. Assign initial pipeline_status if missing
      if (!nextPipelineStatus) {
        if (row.verification_status === SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED && AUTHORIZED_OFFICIAL_STIHL_SOURCES.has(String(row.official_source || '').toUpperCase())) {
          nextPipelineStatus = SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED;
        } else if (row.observation_source === 'PURCHASE_DOCUMENT') {
          nextPipelineStatus = SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED;
        } else {
          nextPipelineStatus = SERIAL_PIPELINE_STATUSES.USER_REPORTED;
        }
        needsUpdate = true;
      }

      // 4. Cross-check against official anchors if available
      if (officialAnchors) {
        const anchor = findOfficialAnchor(officialAnchors, row.serial_normalized);
        if (anchor && (anchor.model || anchor.canonical_model_id)) {
          const anchorSlug = normalizeModelSlugToken(anchor.canonical_model_id || anchor.model);
          const reportedSlug = normalizeModelSlugToken(row.matched_model_slug || row.user_reported_model_normalized);
          if (anchorSlug && reportedSlug && anchorSlug !== reportedSlug) {
            nextPipelineStatus = SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE;
            nextVerificationStatus = SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE;
            nextConflictReason = `Anchor reports "${anchor.model || anchor.canonical_model_id}", observation reports "${row.matched_model_slug || row.user_reported_model_normalized}".`;
            needsUpdate = true;
          }
        }
      }

      if (needsUpdate) {
        await dbRun(db, `
          UPDATE field_observations
          SET purchase_year = ?,
              build_year_estimate = ?,
              pipeline_status = ?,
              verification_status = ?,
              official_source = ?,
              conflict_reason = COALESCE(?, conflict_reason),
              review_status_note = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE observation_id = ?
        `, [
          nextPurchaseYear ?? null,
          nextBuildYear ?? null,
          nextPipelineStatus,
          nextVerificationStatus,
          nextOfficialSource,
          nextConflictReason,
          nextNote,
          row.observation_id
        ]);
        correctedRows += 1;
      }
    }
  } catch {
    return { migrated: true, correctedRows };
  }

  return { migrated: true, correctedRows };
}

export async function enqueueFieldObservation({ db, database, payload = {} }) {
  if (!db) {
    return { ok: false, statusCode: 500, error: 'SERVICE_UNAVAILABLE' };
  }

  if (payload.consent !== true) {
    return { ok: false, statusCode: 400, error: 'CONSENT_REQUIRED' };
  }

  for (const forbiddenKey of FORBIDDEN_RAW_TEXT_KEYS) {
    if (payload[forbiddenKey] !== undefined && payload[forbiddenKey] !== null && String(payload[forbiddenKey]).trim() !== '') {
      return { ok: false, statusCode: 400, error: 'RAW_RECEIPT_TEXT_FORBIDDEN' };
    }
  }

  const rawSerial = typeof payload.serial === 'string' ? payload.serial.trim() : '';
  const cleanSerial = rawSerial.replace(/[^a-zA-Z0-9]/g, '');
  if (!cleanSerial || cleanSerial.length < 8 || cleanSerial.length > 15) {
    return { ok: false, statusCode: 400, error: 'INVALID_SERIAL' };
  }

  const rawReportedModel = typeof payload.reportedModel === 'string' ? payload.reportedModel.trim() : '';
  if (!rawReportedModel || rawReportedModel.length > 80) {
    return { ok: false, statusCode: 400, error: 'INVALID_MODEL_INPUT' };
  }

  const observationSource = typeof payload.observationSource === 'string'
    ? payload.observationSource.trim().toUpperCase()
    : '';
  if (!VALID_OBSERVATION_SOURCES.has(observationSource)) {
    return { ok: false, statusCode: 400, error: 'INVALID_SOURCE' };
  }

  // Hard P0 safety rule: purchase proof must NEVER equate purchase year with buildYearEstimate
  if (observationSource === 'PURCHASE_DOCUMENT' && payload.buildYearEstimate != null && payload.buildYearEstimate !== '') {
    return {
      ok: false,
      statusCode: 400,
      error: 'PURCHASE_YEAR_NOT_BUILD_YEAR',
      message: 'Aankoopdatum of aankoopjaar is geen productiedatum of bouwjaar.'
    };
  }

  const purchaseDate = normalizePurchaseDate(payload.purchaseDate);
  const purchaseYear = normalizeYear(payload.purchaseYear) || (purchaseDate ? Number(purchaseDate.slice(0, 4)) : null);
  const explicitBuildYear = observationSource === 'PURCHASE_DOCUMENT' ? null : normalizeYear(payload.buildYearEstimate);
  const confirmedSpecs = sanitizeConfirmedSpecs(payload.confirmedSpecs);

  const rawMatchedSlug = typeof payload.matchedModelSlug === 'string' ? payload.matchedModelSlug.trim().toLowerCase() : '';
  let matchedModelSlug = null;
  let matchedModelName = null;
  if (rawMatchedSlug && database) {
    const allIdentities = buildSearchableIdentities(database);
    const found = allIdentities.find((id) => id.slug === rawMatchedSlug || id.slug.replace(/^stihl-/, '') === rawMatchedSlug);
    if (found) {
      matchedModelSlug = found.slug;
      matchedModelName = found.model_name;
    }
  }

  const userReportedModelNormalized = normalizeSearchQuery(rawReportedModel);
  const decodeResult = decodeStihlCode(cleanSerial, database || { official_serial_anchors: {}, factory_codes: {} });
  const decoderIdentityStatus = decodeResult.modelIdentityStatus || 'UNKNOWN';
  const decoderPredictedSeries = decodeResult.probableModelSeries || decodeResult.model || null;
  const decoderCandidateSlugsJson = JSON.stringify(decodeResult.modelAssist?.candidates?.map((c) => c.slug) || []);

  const serialHash = crypto.createHash('sha256').update(cleanSerial).digest('hex');
  const dedupeTarget = matchedModelSlug || userReportedModelNormalized;
  const dedupeKey = crypto.createHash('sha256').update(`${serialHash}:${dedupeTarget}`).digest('hex');

  // Ensure schema columns exist before writing
  await ensureAndReconcileFieldObservations(db, null);

  // Check duplicate observation first
  try {
    const existingSame = await dbGet(db, `
      SELECT observation_id, pipeline_status, verification_status, purchase_date, purchase_year
      FROM field_observations WHERE dedupe_key = ? LIMIT 1
    `, [dedupeKey]);
    if (existingSame) {
      if ((purchaseDate && !existingSame.purchase_date) || (purchaseYear && !existingSame.purchase_year)) {
        await dbRun(db, `
          UPDATE field_observations
          SET purchase_date = COALESCE(purchase_date, ?),
              purchase_year = COALESCE(purchase_year, ?),
              confirmed_specs_json = COALESCE(confirmed_specs_json, ?),
              updated_at = CURRENT_TIMESTAMP
          WHERE observation_id = ?
        `, [purchaseDate, purchaseYear, confirmedSpecs ? JSON.stringify(confirmedSpecs) : null, existingSame.observation_id]);
      }
      return {
        ok: true,
        statusCode: 200,
        duplicate: true,
        observationId: existingSame.observation_id,
        pipelineStatus: existingSame.pipeline_status || existingSame.verification_status,
        officialSerialVerified: (existingSame.pipeline_status || existingSame.verification_status) === SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED
      };
    }
  } catch {
    // Continue to insert
  }

  // Conflict detection:
  // A) Against official STIHL anchors for the same exact serial
  // B) Against earlier observations for the same serialHash reporting a different model
  let conflictReason = null;
  const anchor = findOfficialAnchor(database?.official_serial_anchors, cleanSerial);
  const reportedToken = normalizeModelSlugToken(matchedModelSlug || rawReportedModel);
  if (anchor && (anchor.model || anchor.canonical_model_id)) {
    const anchorToken = normalizeModelSlugToken(anchor.canonical_model_id || anchor.model);
    if (anchorToken && reportedToken && anchorToken !== reportedToken) {
      conflictReason = `OFFICIAL_ANCHOR_MISMATCH: official="${anchor.model || anchor.canonical_model_id}", reported="${rawReportedModel}"`;
    }
  }

  if (!conflictReason) {
    try {
      const priorOthers = await dbAll(db, `
        SELECT observation_id, matched_model_slug, user_reported_model_raw, user_reported_model_normalized
        FROM field_observations WHERE serial_hash = ?
      `, [serialHash]);
      for (const other of priorOthers) {
        const otherToken = normalizeModelSlugToken(other.matched_model_slug || other.user_reported_model_normalized);
        if (otherToken && reportedToken && otherToken !== reportedToken) {
          conflictReason = `PRIOR_OBSERVATION_MISMATCH: prior="${other.user_reported_model_raw}", reported="${rawReportedModel}"`;
          await dbRun(db, `
            UPDATE field_observations
            SET pipeline_status = CASE
                  WHEN pipeline_status = 'OFFICIAL_STIHL_VERIFIED' THEN pipeline_status
                  ELSE ?
                END,
                verification_status = CASE
                  WHEN verification_status = 'OFFICIAL_STIHL_VERIFIED' THEN verification_status
                  ELSE ?
                END,
                conflict_reason = COALESCE(conflict_reason, ?),
                updated_at = CURRENT_TIMESTAMP
            WHERE observation_id = ?
          `, [
            SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE,
            SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE,
            `NEW_OBSERVATION_MISMATCH: reported="${rawReportedModel}"`,
            other.observation_id
          ]);
          break;
        }
      }
    } catch {
      // ignore read failure
    }
  }

  let pipelineStatus;
  if (conflictReason) {
    pipelineStatus = SERIAL_PIPELINE_STATUSES.CONFLICTING_EVIDENCE;
  } else if (payload.queueForVerification === true || (!anchor && decoderIdentityStatus !== 'EXACT_MODEL_IDENTIFIED')) {
    pipelineStatus = observationSource === 'PURCHASE_DOCUMENT'
      ? SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED
      : SERIAL_PIPELINE_STATUSES.NEEDS_VERIFICATION;
  } else if (observationSource === 'PURCHASE_DOCUMENT') {
    pipelineStatus = SERIAL_PIPELINE_STATUSES.PURCHASE_DOCUMENT_REPORTED;
  } else {
    pipelineStatus = SERIAL_PIPELINE_STATUSES.USER_REPORTED;
  }

  const observationId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');

  const stmt = `INSERT INTO field_observations (
    observation_id, dedupe_key, serial_normalized, serial_hash,
    decoder_identity_status, decoder_predicted_series, decoder_candidate_slugs_json,
    user_reported_model_raw, user_reported_model_normalized,
    matched_model_slug, matched_model_name, observation_source,
    verification_status, pipeline_status, purchase_date, purchase_year,
    build_year_estimate, confirmed_specs_json, conflict_reason, consent_version
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'v2');`;

  await dbRun(db, stmt, [
    observationId,
    dedupeKey,
    cleanSerial,
    serialHash,
    decoderIdentityStatus,
    decoderPredictedSeries,
    decoderCandidateSlugsJson,
    rawReportedModel,
    userReportedModelNormalized,
    matchedModelSlug,
    matchedModelName,
    observationSource,
    pipelineStatus,
    pipelineStatus,
    purchaseDate,
    purchaseYear,
    explicitBuildYear,
    confirmedSpecs ? JSON.stringify(confirmedSpecs) : null,
    conflictReason
  ]);

  return {
    ok: true,
    statusCode: 201,
    duplicate: false,
    observationId,
    pipelineStatus,
    officialSerialVerified: false,
    conflictDetected: Boolean(conflictReason),
    conflictReason: conflictReason || null,
    serialMasked: maskSerialSafe(cleanSerial),
    purchaseYearSeparateFromBuildYear: true
  };
}

export async function listSerialVerificationQueue(db, { status = null, limit = 100 } = {}) {
  if (!db) return { counts: {}, items: [] };
  await ensureAndReconcileFieldObservations(db, null);

  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));

  const countRows = await dbAll(db, `
    SELECT COALESCE(pipeline_status, verification_status) AS status, COUNT(*) AS count
    FROM field_observations
    GROUP BY COALESCE(pipeline_status, verification_status)
  `);

  const counts = {};
  for (const st of Object.values(SERIAL_PIPELINE_STATUSES)) counts[st] = 0;
  for (const r of countRows) {
    if (r.status) counts[r.status] = Number(r.count || 0);
  }

  let whereSql = '';
  const params = [];
  if (status && Object.values(SERIAL_PIPELINE_STATUSES).includes(status)) {
    whereSql = `WHERE COALESCE(pipeline_status, verification_status) = ?`;
    params.push(status);
  }

  const rows = await dbAll(db, `
    SELECT observation_id, serial_hash, serial_normalized, observation_source,
           user_reported_model_raw, matched_model_slug, matched_model_name,
           COALESCE(pipeline_status, verification_status) AS pipeline_status,
           purchase_date, purchase_year, build_year_estimate,
           conflict_reason, official_source, promoted_reference,
           created_at, reviewed_at
    FROM field_observations
    ${whereSql}
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `, [...params, safeLimit]);

  return {
    counts,
    items: rows.map((r) => ({
      observation_id: r.observation_id,
      serial_hash: r.serial_hash,
      serial_masked: maskSerialSafe(r.serial_normalized),
      observation_source: r.observation_source,
      reported_model: r.user_reported_model_raw,
      matched_model_slug: r.matched_model_slug,
      matched_model_name: r.matched_model_name,
      pipeline_status: r.pipeline_status,
      purchase_date: r.purchase_date,
      purchase_year: r.purchase_year,
      build_year_estimate: r.build_year_estimate,
      conflict_reason: r.conflict_reason,
      official_source: r.official_source,
      promoted_reference: r.promoted_reference,
      created_at: r.created_at,
      reviewed_at: r.reviewed_at
    }))
  };
}

export async function verifySerialObservationOfficially({
  db,
  observationId,
  officialSource,
  promotedReference,
  officialModelSlug = null,
  verifiedBuildYear = null,
  note = null
}) {
  if (!db) return { ok: false, statusCode: 500, error: 'SERVICE_UNAVAILABLE' };
  await ensureAndReconcileFieldObservations(db, null);

  const cleanObsId = String(observationId || '').trim();
  const cleanSource = String(officialSource || '').trim().toUpperCase();
  const cleanRef = String(promotedReference || '').trim();

  if (!cleanObsId) return { ok: false, statusCode: 400, error: 'MISSING_OBSERVATION_ID' };
  if (!AUTHORIZED_OFFICIAL_STIHL_SOURCES.has(cleanSource)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'UNVERIFIED_SOURCE_FORBIDDEN',
      message: 'Promotie naar OFFICIAL_STIHL_VERIFIED is uitsluitend toegestaan vanuit een geautoriseerde officiële STIHL-bron.'
    };
  }
  if (/scrape|bypass|captcha/i.test(cleanSource) || /scrape|bypass|captcha/i.test(cleanRef)) {
    return { ok: false, statusCode: 403, error: 'UNAUTHORIZED_AUTOMATION_FORBIDDEN' };
  }
  if (!cleanRef || cleanRef.length < 4) {
    return { ok: false, statusCode: 400, error: 'PROMOTED_REFERENCE_REQUIRED' };
  }

  const existing = await dbGet(db, `
    SELECT observation_id, matched_model_slug, serial_normalized
    FROM field_observations WHERE observation_id = ? LIMIT 1
  `, [cleanObsId]);

  if (!existing) {
    return { ok: false, statusCode: 404, error: 'OBSERVATION_NOT_FOUND' };
  }

  const safeBuildYear = normalizeYear(verifiedBuildYear);
  const nextSlug = officialModelSlug ? String(officialModelSlug).trim().toLowerCase() : existing.matched_model_slug;

  await dbRun(db, `
    UPDATE field_observations
    SET pipeline_status = ?,
        verification_status = ?,
        official_source = ?,
        promoted_reference = ?,
        matched_model_slug = COALESCE(?, matched_model_slug),
        build_year_estimate = COALESCE(?, build_year_estimate),
        conflict_reason = NULL,
        review_status_note = COALESCE(?, review_status_note),
        reviewed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE observation_id = ?
  `, [
    SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED,
    SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED,
    cleanSource,
    cleanRef.slice(0, 120),
    nextSlug,
    safeBuildYear,
    note ? String(note).slice(0, 200) : `Officieel geverifieerd via ${cleanSource}`,
    cleanObsId
  ]);

  return {
    ok: true,
    statusCode: 200,
    observationId: cleanObsId,
    pipelineStatus: SERIAL_PIPELINE_STATUSES.OFFICIAL_STIHL_VERIFIED,
    officialSource: cleanSource,
    promotedReference: cleanRef.slice(0, 120)
  };
}
