/**
 * src/knowledge/SharedKnowledgeBank.js
 *
 * Wave 8I — read-only access to the shared knowledge bank.
 *
 * The bank keeps the original archives unchanged. Everything that the matching
 * code may use comes from `extracted-evidence/part_evidence.jsonl`, a derived
 * file whose records must name the source, the proof status and the original
 * evidence date.
 *
 * Rules enforced here:
 *  - a collected fact is not automatically proof (`proof_status` stays
 *    `UNVERIFIED_SOURCE_FACT` until a document proves it);
 *  - a marketplace listing can never corroborate itself;
 *  - only `DOCUMENTARY_CORROBORATION` facts from an independent source are
 *    usable for Two-Gate activation;
 *  - a GTIN must pass the GS1 check digit before it is kept.
 *
 * This module does not match offers. `OfferEvidenceMatcher` and
 * `EbayHighVolumeEngine` keep that role.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { validateGtin } from '../affiliate/GtinValidator.js';
import { EVIDENCE_FILE, MANIFEST_FILE } from './KnowledgeBankPath.js';

export const MANIFEST_SCHEMA = 'stihl-knowledge-bank-manifest-v1';
export const EVIDENCE_SCHEMA = 'stihl-knowledge-evidence-v1';
export const IMPORT_VERSION = 'wave8j-knowledge-v2';
export const MODEL_FACTS_FILE = path.join('extracted-evidence', 'model_technical_facts.jsonl');
export const EXTRACTION_REPORT_FILE = path.join('extracted-evidence', 'extraction_report.json');

export const PROOF_STATUS = Object.freeze({
  UNVERIFIED: 'UNVERIFIED_SOURCE_FACT',
  DOCUMENTARY: 'DOCUMENTARY_CORROBORATION',
  CONFLICT: 'CONFLICT',
  REJECTED: 'REJECTED'
});

export const INDEPENDENCE = Object.freeze({
  INDEPENDENT: 'INDEPENDENT',
  MARKETPLACE_DERIVED: 'MARKETPLACE_DERIVED'
});

export const FACT_TYPE = Object.freeze({
  GTIN: 'GTIN',
  OEM_PART_NUMBER: 'OEM_PART_NUMBER',
  ALTERNATIVE_PART_NUMBER: 'ALTERNATIVE_PART_NUMBER',
  MODEL_COMPATIBILITY: 'MODEL_COMPATIBILITY',
  TECHNICAL_SPEC: 'TECHNICAL_SPEC',
  SERVICE_DATA: 'SERVICE_DATA',
  MAINTENANCE_KIT: 'MAINTENANCE_KIT'
});

const compact = value => String(value ?? '').replace(/\D/g, '');

export function sha256File(file) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

/**
 * Reads and optionally re-hashes the manifest. A missing manifest is a
 * `NOT_BUILT` outcome, never a list of missing source archives.
 */
export function loadKnowledgeBankManifest(root, { verifyHashes = true, hashFile = sha256File, fsImpl = fs } = {}) {
  const manifestPath = path.join(String(root || ''), MANIFEST_FILE);
  let manifest;
  try {
    manifest = JSON.parse(fsImpl.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      status: error?.code === 'ENOENT' ? 'MANIFEST_NOT_FOUND' : 'MANIFEST_UNREADABLE',
      path: manifestPath,
      error: String(error?.message || error)
    };
  }
  if (manifest?.schema_version !== MANIFEST_SCHEMA) {
    return { ok: false, status: 'MANIFEST_SCHEMA_UNSUPPORTED', path: manifestPath, schema_version: manifest?.schema_version || null };
  }
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  const derivedArtifacts = Array.isArray(manifest.derived_artifacts) ? manifest.derived_artifacts : [];
  const isPortableCloudBundle = Boolean(manifest.portable_cloud_bundle);
  const verified = [];
  for (const entry of files) {
    const absolute = path.join(root, entry.relative_path || '');
    const row = { ...entry, absolute_path: absolute, integrity: 'UNKNOWN' };
    if (verifyHashes) {
      if (isPortableCloudBundle) {
        row.integrity = 'SOURCE_HASH_MANIFEST_ONLY';
      } else {
        try {
          row.observed_sha256 = hashFile(absolute);
          row.integrity = row.observed_sha256 === entry.sha256 ? 'MATCH' : 'DRIFT';
        } catch (error) {
          row.integrity = error?.code === 'ENOENT' ? 'ABSENT' : 'UNREADABLE';
          row.integrity_error = String(error?.code || error?.message || error);
        }
      }
    }
    verified.push(row);
  }
  const verifiedDerived = [];
  for (const artifact of derivedArtifacts) {
    const absolute = path.join(root, artifact.relative_path || '');
    const row = { ...artifact, absolute_path: absolute, integrity: 'UNKNOWN' };
    if (verifyHashes) {
      try {
        row.observed_sha256 = hashFile(absolute);
        row.integrity = row.observed_sha256 === artifact.sha256 ? 'MATCH' : 'DRIFT';
      } catch (error) {
        row.integrity = error?.code === 'ENOENT' ? 'ABSENT' : 'UNREADABLE';
        row.integrity_error = String(error?.code || error?.message || error);
      }
    }
    verifiedDerived.push(row);
  }
  return {
    ok: true,
    status: 'OK',
    path: manifestPath,
    manifest,
    files: verified,
    derived_artifacts: verifiedDerived,
    verify: summarizeIntegrity(verified),
    verify_derived: summarizeIntegrity(verifiedDerived)
  };
}

export function summarizeIntegrity(files) {
  const summary = { checked: files.length, match: 0, drift: 0, absent: 0, unreadable: 0, source_manifest_only: 0, archives_not_parsed: 0 };
  for (const file of files) {
    if (file.integrity === 'MATCH') summary.match += 1;
    else if (file.integrity === 'DRIFT') summary.drift += 1;
    else if (file.integrity === 'ABSENT') summary.absent += 1;
    else if (file.integrity === 'UNREADABLE') summary.unreadable += 1;
    else if (file.integrity === 'SOURCE_HASH_MANIFEST_ONLY') summary.source_manifest_only += 1;
    if (file.extraction === 'ARCHIVE_INVENTORY_ONLY') summary.archives_not_parsed += 1;
  }
  return summary;
}

const PERSONAL_PATH_OR_SECRET_RE = /(?:file:\/\/\/[a-zA-Z]:\/|[a-zA-Z]:(?:\\+|\/)(?:Users|Downloads|Documents)|\/Users\/|GelliusSnippe|EBAY_CLIENT_SECRET|gho_[A-Za-z0-9_]{10,}|Bearer\s+[A-Za-z0-9._\-]{15,})/i;

export function containsSensitivePathOrSecret(text) {
  return PERSONAL_PATH_OR_SECRET_RE.test(String(text || ''));
}

export function sanitizeTextForCloud(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/[a-zA-Z]:\\+(?:Users|Downloads|Documents)[^"'\s)}\]]*/gi, '<LOCAL_SOURCE_ARCHIVE>')
    .replace(/file:\/\/\/[a-zA-Z]:\/[^"'\s)}\]]*/gi, '<LOCAL_SOURCE_URI>');
}

export function sanitizeManifestForCloud(manifest, { derivedArtifacts = [] } = {}) {
  const files = (Array.isArray(manifest?.files) ? manifest.files : []).map(entry => ({
    name: entry.name,
    category: entry.category,
    relative_path: entry.relative_path,
    requested: Boolean(entry.requested),
    source_mtime: entry.source_mtime || null,
    size_bytes: entry.size_bytes ?? null,
    sha256: entry.sha256 || null,
    extraction: entry.extraction || 'PENDING',
    duplicate_copies: Array.isArray(entry.duplicates) ? entry.duplicates.length + 1 : 1
  }));
  const duplicatesSummary = (Array.isArray(manifest?.duplicates) ? manifest.duplicates : []).map(d => ({
    file: d.file,
    copies: d.copies,
    identical: d.identical,
    different_content: d.different_content
  }));
  return {
    schema_version: MANIFEST_SCHEMA,
    import_version: manifest?.import_version || IMPORT_VERSION,
    portable_cloud_bundle: true,
    generated_at: new Date().toISOString(),
    source_environment: 'WORKSTATION_SANITIZED_REFERENCE',
    originals_modified: false,
    originals_excluded_from_bundle: true,
    requested_files: manifest?.requested_files || [],
    found: manifest?.found ?? files.filter(f => f.requested).length,
    required_total: manifest?.required_total ?? 15,
    recovery_report_present: Boolean(manifest?.recovery_report_present),
    files,
    duplicates_summary: duplicatesSummary,
    derived_artifacts: derivedArtifacts
  };
}

export function loadModelTechnicalFacts(root, { fsImpl = fs } = {}) {
  const file = path.join(String(root || ''), MODEL_FACTS_FILE);
  try {
    const lines = readEvidenceLines(file, fsImpl);
    const records = [];
    const invalid = [];
    lines.forEach((line, index) => {
      try {
        const parsed = JSON.parse(line);
        if (!parsed?.model_id || !parsed?.fact_type || parsed?.value == null || !parsed?.source_file) {
          invalid.push({ line: index + 1, reason: 'INCOMPLETE_MODEL_FACT' });
          return;
        }
        records.push(parsed);
      } catch {
        invalid.push({ line: index + 1, reason: 'JSON_INVALID' });
      }
    });
    return { ok: true, status: 'OK', path: file, records, invalid };
  } catch (error) {
    return {
      ok: false,
      status: error?.code === 'ENOENT' ? 'MODEL_FACTS_NOT_EXTRACTED' : 'MODEL_FACTS_UNREADABLE',
      path: file,
      records: [],
      invalid: []
    };
  }
}

function readEvidenceLines(file, fsImpl) {
  const text = fsImpl.readFileSync(file, 'utf8');
  return text.split('\n').filter(line => line.trim().length > 0);
}

/**
 * Validates one derived evidence record. Anything incomplete is returned with
 * a reason and is never used as corroboration.
 */
export function validateEvidenceRecord(record, { index = 0 } = {}) {
  const errors = [];
  const partNumber = compact(record?.part_number);
  if (!/^\d{11}$/.test(partNumber)) errors.push('PART_NUMBER_INVALID');
  const factType = String(record?.fact_type || '');
  if (!Object.values(FACT_TYPE).includes(factType)) errors.push('FACT_TYPE_INVALID');
  const value = String(record?.value ?? '').trim();
  if (!value) errors.push('VALUE_EMPTY');
  if (!record?.source_file) errors.push('SOURCE_FILE_MISSING');
  const proofStatus = String(record?.proof_status || PROOF_STATUS.UNVERIFIED);
  if (!Object.values(PROOF_STATUS).includes(proofStatus)) errors.push('PROOF_STATUS_INVALID');
  const independence = String(record?.independence || INDEPENDENCE.INDEPENDENT);
  if (!Object.values(INDEPENDENCE).includes(independence)) errors.push('INDEPENDENCE_INVALID');
  const evidenceDate = record?.original_evidence_date || record?.captured_at || null;
  if (!evidenceDate) errors.push('EVIDENCE_DATE_MISSING');
  if (factType === FACT_TYPE.GTIN && validateGtin(value).valid !== true) errors.push('GTIN_CHECK_DIGIT_FAILED');
  if (factType === FACT_TYPE.OEM_PART_NUMBER && !/^\d{11}$/.test(compact(value))) errors.push('OEM_PART_NUMBER_INVALID');
  return {
    ok: errors.length === 0,
    errors,
    record: {
      ...record,
      part_number: partNumber,
      fact_type: factType,
      value,
      proof_status: proofStatus,
      independence,
      original_evidence_date: record?.original_evidence_date || null,
      captured_at: record?.captured_at || null,
      evidence_date: evidenceDate,
      evidence_date_source: record?.original_evidence_date ? 'ORIGINAL' : 'CAPTURED',
      line: index + 1
    }
  };
}

export function loadDerivedEvidence(root, { fsImpl = fs } = {}) {
  const file = path.join(String(root || ''), EVIDENCE_FILE);
  let lines;
  try {
    lines = readEvidenceLines(file, fsImpl);
  } catch (error) {
    return {
      ok: false,
      status: error?.code === 'ENOENT' ? 'EVIDENCE_NOT_EXTRACTED' : 'EVIDENCE_UNREADABLE',
      path: file,
      records: [],
      invalid: []
    };
  }
  const records = [];
  const invalid = [];
  lines.forEach((line, index) => {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      invalid.push({ line: index + 1, errors: ['JSON_INVALID'] });
      return;
    }
    const checked = validateEvidenceRecord(parsed, { index });
    if (checked.ok) records.push(checked.record);
    else invalid.push({ line: index + 1, errors: checked.errors, part_number: parsed?.part_number || null });
  });
  return { ok: true, status: 'OK', path: file, records, invalid };
}

/**
 * Indexes usable facts per part number. Only `DOCUMENTARY_CORROBORATION` from an
 * independent source is marked `usable_for_two_gate`.
 */
export function buildKnowledgeEvidenceIndex(records = []) {
  const parts = new Map();
  const stats = {
    records: 0,
    usable: 0,
    unverified: 0,
    marketplace_derived: 0,
    gtins: 0,
    oem_numbers: 0,
    models: 0,
    alternatives: 0,
    technical: 0,
    service: 0,
    conflicts: 0
  };
  const ensure = partNumber => {
    let entry = parts.get(partNumber);
    if (!entry) {
      entry = {
        part_number: partNumber,
        gtins: [],
        oem_numbers: [],
        models: [],
        alternatives: [],
        technical: [],
        service: [],
        facts: [],
        sources: []
      };
      parts.set(partNumber, entry);
    }
    return entry;
  };
  const usable = record =>
    record.proof_status === PROOF_STATUS.DOCUMENTARY
    && record.independence === INDEPENDENCE.INDEPENDENT;

  for (const record of records) {
    const entry = ensure(record.part_number);
    stats.records += 1;
    const isUsable = usable(record);
    if (isUsable) stats.usable += 1;
    else if (record.independence === INDEPENDENCE.MARKETPLACE_DERIVED) stats.marketplace_derived += 1;
    else stats.unverified += 1;
    if (record.proof_status === PROOF_STATUS.CONFLICT) stats.conflicts += 1;
    if (!entry.sources.includes(record.source_file)) entry.sources.push(record.source_file);
    entry.facts.push({
      fact_type: record.fact_type,
      value: record.value,
      source_file: record.source_file,
      document_title: record.document_title || null,
      document_page: record.document_page ?? null,
      original_evidence_date: record.original_evidence_date,
      evidence_date: record.evidence_date || record.original_evidence_date,
      evidence_date_source: record.evidence_date_source || 'ORIGINAL',
      proof_status: record.proof_status,
      usable_for_two_gate: isUsable
    });
    if (!isUsable) continue;
    if (record.fact_type === FACT_TYPE.GTIN && !entry.gtins.some(g => g.value === record.value)) {
      entry.gtins.push({ value: record.value, source_file: record.source_file, proof_status: record.proof_status });
      stats.gtins += 1;
    } else if (record.fact_type === FACT_TYPE.OEM_PART_NUMBER && !entry.oem_numbers.includes(record.value)) {
      entry.oem_numbers.push(record.value);
      stats.oem_numbers += 1;
    } else if (record.fact_type === FACT_TYPE.ALTERNATIVE_PART_NUMBER && !entry.alternatives.includes(record.value)) {
      entry.alternatives.push(record.value);
      stats.alternatives += 1;
    } else if (record.fact_type === FACT_TYPE.MODEL_COMPATIBILITY && !entry.models.includes(record.value)) {
      entry.models.push(record.value);
      stats.models += 1;
    } else if (record.fact_type === FACT_TYPE.TECHNICAL_SPEC) {
      entry.technical.push({ value: record.value, source_file: record.source_file });
      stats.technical += 1;
    } else if (record.fact_type === FACT_TYPE.SERVICE_DATA || record.fact_type === FACT_TYPE.MAINTENANCE_KIT) {
      entry.service.push({ value: record.value, source_file: record.source_file });
      stats.service += 1;
    }
  }
  return { parts, stats };
}

/**
 * Facts for one part number. `usable_for_two_gate` facts may corroborate an
 * offer; unverified facts are returned for review only.
 */
export function lookupKnowledgeEvidence(index, partNumber) {
  const pn = compact(partNumber);
  const entry = index?.parts?.get(pn) || null;
  if (!entry) {
    return { part_number: pn, found: false, usable: false, gtins: [], oem_numbers: [], models: [], alternatives: [], facts: [], sources: [] };
  }
  const usableFacts = entry.facts.filter(fact => fact.usable_for_two_gate);
  return {
    ...entry,
    found: true,
    usable: usableFacts.length > 0,
    usable_fact_count: usableFacts.length
  };
}
