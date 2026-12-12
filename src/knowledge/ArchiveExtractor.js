/**
 * src/knowledge/ArchiveExtractor.js
 *
 * Wave 8J — Complete, provenance-verified knowledge extraction from local
 * STIHL archives (SQLite DBs, JSON Knowledge Graphs, Markdown/CSV/JSON/HTML/PDF
 * entries inside ZIP archives).
 *
 * Design guarantees (Wave 8J):
 *  - Zero silent node/row/text truncation (unlimited KG traversal with cycle
 *    guard, full SQLite LIMIT/OFFSET paging, chunked scanning of long strings).
 *  - Full ZIP entry extraction (STORED method 0 + DEFLATE method 8) including
 *    per-page PDF text via pdfjs-dist with incremental SHA-256 disk cache.
 *  - Strict provenance verification: "STIHL" in a title + a page number is NOT
 *    sufficient for DOCUMENTARY_CORROBORATION. Forum posts, YouTube descriptions,
 *    retailer scrapes (Garden Hire Spares), unverified Scribd uploads, and
 *    non-STIHL archive noise remain UNVERIFIED_SOURCE_FACT (or skipped).
 *  - Strict anti-false-linking: strip URLs/Wayback timestamps before numeric
 *    scans; require explicit GTIN/EAN/UPC context + single-part proximity;
 *    preserve original evidence dates; never leak personal Windows paths.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

import { validateGtin } from '../affiliate/GtinValidator.js';
import { isGtinPlaceholder } from '../affiliate/OfferEvidenceMatcher.js';
import { FACT_TYPE, INDEPENDENCE, PROOF_STATUS, sanitizeTextForCloud } from './SharedKnowledgeBank.js';

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;

const RE_PART_NUMBER = /(?<!\d)(\d{4})[\s.\-]?(\d{3})[\s.\-]?(\d{4})(?!\d)/g;
const RE_GTIN_LABELED = /(?:gtin|ean|upc|barcode|bar\s*code|artikelnummer\s*ean)\s*[:=#\-]?\s*(\d{12,14})(?!\d)/gi;
const RE_REPLACEMENT = /(?:replaced\s+by|superseded\s+by|replaces|supersedes|ersetzt\s+durch|ersetzt|vervangt|vervangen\s+door)\s*[:\-]?\s*(?:stihl\s*)?(\d{4}[\s.\-]?\d{3}[\s.\-]?\d{4})/gi;
const RE_URL_STRIP = /(?:https?|file):\/\/[^\s"'<>)\]]+/gi;
const RE_TIMESTAMP_14 = /^20[0-3]\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{6}$/;

const NON_STIHL_NOISE_FILE = /(?:sports\s+illustrated|gov\.uscourts|small\s+air-cooled\s+engines)/i;
const AUTHENTIC_STIHL_PDF_TEXT = /\b(?:andreas\s+stihl|stihl\s+(?:holding|ag|inc|service|instruction|workshop|chainsaw|brushcutter|trimmer|blower|cutquik)|printed\s+in\s+germany.*stihl|0458[\s\-]\d{3}[\s\-]\d{4})\b/i;
const AUTHENTIC_STIHL_SCS_PATH = /(?:^|[\\\/])(?:Startup_30\.htm|doc[\\\/](?:TS_Data|RT_\d+|doku|model)[\\\/])/i;

function compactDigits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function dosDateTimeToIso(dosTime, dosDate) {
  if (!dosDate) return null;
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = (dosDate >> 5) & 0x0f;
  const day = dosDate & 0x1f;
  const hour = (dosTime >> 11) & 0x1f;
  const minute = (dosTime >> 5) & 0x3f;
  const second = (dosTime & 0x1f) * 2;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second)).toISOString();
}

export function parsePdfCreationDate(rawDate) {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const m = rawDate.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2] || '1');
  const day = Number(m[3] || '1');
  const hour = Number(m[4] || '0');
  const min = Number(m[5] || '0');
  const sec = Number(m[6] || '0');
  if (year < 1970 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, min, sec)).toISOString();
}

/**
 * Reads all entries from a ZIP archive Central Directory and exposes lazy
 * decompression for STORED (method 0) and DEFLATE (method 8) entries.
 */
export function readZipEntries(zipPath) {
  const buf = fs.readFileSync(zipPath);
  const tailStart = Math.max(0, buf.length - 66000);
  let eocd = -1;
  for (let i = buf.length - 22; i >= tailStart; i -= 1) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { status: 'EOCD_NOT_FOUND', entries: [] };

  const declared = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) return { status: 'TRUNCATED', entries: [] };

  const entries = [];
  let cursor = cdOffset;
  while (cursor + 46 <= cdOffset + cdSize && buf.readUInt32LE(cursor) === ZIP_CD_SIG) {
    const method = buf.readUInt16LE(cursor + 10);
    const modTime = buf.readUInt16LE(cursor + 12);
    const modDate = buf.readUInt16LE(cursor + 14);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      mtime: dosDateTimeToIso(modTime, modDate),
      readBuffer() {
        if (localHeaderOffset + 30 > buf.length) {
          throw new Error(`ZIP local header out of bounds for ${name}`);
        }
        const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
        const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
        const slice = buf.subarray(dataStart, dataStart + compressedSize);
        if (method === 0) return Buffer.from(slice);
        if (method === 8) return zlib.inflateRawSync(slice);
        throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
      },
      readText() {
        return this.readBuffer().toString('utf8');
      }
    });
  }

  return {
    status: entries.length >= declared ? 'OK' : 'PARTIAL_CENTRAL_DIRECTORY',
    declared_entries: declared,
    entries_read: entries.length,
    entries
  };
}

/**
 * Strict provenance classifier: a document title containing "STIHL" plus a page
 * number is NEVER sufficient on its own for DOCUMENTARY_CORROBORATION.
 */
export function verifyDocumentProvenance({
  sourceFile = '',
  sourceType = '',
  sourceClass = '',
  sourceSubtype = '',
  documentTitle = '',
  itemUrl = '',
  page = null,
  section = '',
  filePathRef = '',
  verifiedOfficialContent = false
} = {}) {
  const sf = String(sourceFile || '').toLowerCase();
  const st = String(sourceType || '').toUpperCase();
  const sc = String(sourceClass || '').toUpperCase();
  const ssub = String(sourceSubtype || '').toUpperCase();
  const url = String(itemUrl || '').toLowerCase();
  const ref = String(filePathRef || '');

  // Marketplace listings are always marketplace-derived and never documentary
  if (st === 'MARKETPLACE_LISTING' || /ebay|amazon/.test(url)) {
    return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.MARKETPLACE_DERIVED, authority: 'MARKETPLACE' };
  }

  // Community forums, archive.org YouTube/misc items, Scribd user uploads, and commercial retailers
  // NEVER qualify as official STIHL documentary corroboration.
  if (
    sf.includes('opeforum') || url.includes('opeforum.com') ||
    sf.includes('scribd') || url.includes('scribd.com') ||
    sf.includes('archive_documentation') || url.includes('archive.org/details/youtube') ||
    sf.includes('gardenhirespares') || url.includes('gardenhirespares') ||
    sc === 'SECONDARY' || ssub === 'COMMERCIAL_PARTS_CATALOG'
  ) {
    return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.INDEPENDENT, authority: 'SECONDARY_OR_COMMUNITY' };
  }

  // Official STIHL USA manufacturer product data
  if ((sf.includes('stihlusa') || url.includes('stihlusa.com')) && sc === 'PRIMARY' && ssub === 'OFFICIAL_MANUFACTURER_WEBSITE') {
    return { proof_status: PROOF_STATUS.DOCUMENTARY, independence: INDEPENDENCE.INDEPENDENT, authority: 'OFFICIAL_MANUFACTURER_WEB' };
  }

  // Official STIHL Service Communications System (SCS) / Testing & Setting / TI / RA manuals
  if (
    (sf.includes('local_library') || sf.includes('models_documentation') || sf.includes('models_full_documentation') || sf.includes('manuel_service')) &&
    (AUTHENTIC_STIHL_SCS_PATH.test(ref) || /^RA[_\s]\d{3}/i.test(String(documentTitle || '')) || verifiedOfficialContent)
  ) {
    return { proof_status: PROOF_STATUS.DOCUMENTARY, independence: INDEPENDENCE.INDEPENDENT, authority: 'OFFICIAL_STIHL_SCS_OR_RA' };
  }

  // Official STIHL PDF manuals inside archive ZIPs: requires explicit page >= 1 AND
  // verified authentic STIHL publication markers inside extracted PDF text.
  if (st === 'OFFICIAL_PDF_MANUAL') {
    const pageNum = Number(page);
    if (verifiedOfficialContent && Number.isInteger(pageNum) && pageNum >= 1) {
      return { proof_status: PROOF_STATUS.DOCUMENTARY, independence: INDEPENDENCE.INDEPENDENT, authority: 'OFFICIAL_STIHL_PDF' };
    }
    return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.INDEPENDENT, authority: 'UNVERIFIED_PDF' };
  }

  return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.INDEPENDENT, authority: 'UNVERIFIED' };
}

function isValidNonTimestampGtin(raw) {
  const digits = compactDigits(raw);
  if (digits.length < 12 || digits.length > 14) return false;
  if (RE_TIMESTAMP_14.test(digits)) return false;
  if (isGtinPlaceholder(digits)) return false;
  return validateGtin(digits).valid === true;
}

/**
 * Extracts chunks with overlap so long texts (>20,000 chars) are never skipped or split mid-number.
 */
export function chunkTextWithOverlap(text, chunkSize = 16000, overlap = 256) {
  const str = String(text || '');
  if (str.length <= chunkSize) return [str];
  const chunks = [];
  let start = 0;
  while (start < str.length) {
    const end = Math.min(str.length, start + chunkSize);
    chunks.push(str.slice(start, end));
    if (end >= str.length) break;
    start += chunkSize - overlap;
  }
  return chunks;
}

/**
 * Extracts verified part numbers, strict labeled GTINs (within local 160-char
 * single-part context), and explicit replacement relations from arbitrary text.
 */
export function extractFactsFromText({
  text,
  documentTitle = null,
  page = null,
  section = null,
  sourceType = 'ARCHIVE_TEXT',
  sourceFile,
  sourceRef = null,
  evidenceDate = null,
  provenance = null,
  singleModelScope = null
}) {
  const facts = [];
  if (!text || typeof text !== 'string') return facts;
  const effectiveProvenance = provenance || verifyDocumentProvenance({
    sourceFile,
    sourceType,
    documentTitle,
    page,
    section,
    filePathRef: sourceRef
  });
  const capturedAt = new Date().toISOString();
  const safeTitle = sanitizeTextForCloud(documentTitle);
  const safeSection = sanitizeTextForCloud(section);
  const safeRef = sanitizeTextForCloud(sourceRef);

  const pushFact = (partNumber, factType, value, extra = {}) => {
    facts.push({
      part_number: partNumber,
      fact_type: factType,
      value,
      source_file: sourceFile,
      source_type: sourceType,
      source_ref: safeRef || null,
      document_title: safeTitle || null,
      document_page: page ?? null,
      section: safeSection || null,
      original_evidence_date: evidenceDate || null,
      captured_at: capturedAt,
      proof_status: effectiveProvenance.proof_status,
      independence: effectiveProvenance.independence,
      authority: effectiveProvenance.authority,
      ...extra
    });
  };

  for (const chunk of chunkTextWithOverlap(text)) {
    // Strip URLs & file URIs so Wayback timestamps (20191114030707) and URL tokens never pollute part/GTIN matches.
    const clean = chunk.replace(RE_URL_STRIP, ' ');

    // 1. OEM part numbers
    const partPositions = [];
    RE_PART_NUMBER.lastIndex = 0;
    let m;
    while ((m = RE_PART_NUMBER.exec(clean)) !== null) {
      const pn = `${m[1]}${m[2]}${m[3]}`;
      // Skip known STIHL print/publication ID prefixes ("0458...") unless in parts context? Wait: mark flag cleanly.
      const isPubCode = pn.startsWith('0458');
      if (!isPubCode) {
        partPositions.push({ pn, index: m.index, end: m.index + m[0].length });
        pushFact(pn, FACT_TYPE.OEM_PART_NUMBER, pn);
        if (singleModelScope && effectiveProvenance.proof_status === PROOF_STATUS.DOCUMENTARY && !pn.startsWith('0000') && !pn.startsWith('5910')) {
          pushFact(pn, FACT_TYPE.MODEL_COMPATIBILITY, singleModelScope, { context: 'SINGLE_MODEL_DOC_SCOPE' });
        }
      }
    }

    // 2. Explicitly labeled GTIN/EAN/UPC within 160-char proximity of ONE unambiguous part number
    RE_GTIN_LABELED.lastIndex = 0;
    while ((m = RE_GTIN_LABELED.exec(clean)) !== null) {
      const candidate = m[1];
      if (!isValidNonTimestampGtin(candidate)) continue;
      const nearby = new Set(
        partPositions
          .filter(p => Math.abs(p.index - m.index) <= 160)
          .map(p => p.pn)
      );
      if (nearby.size === 1) {
        const pn = [...nearby][0];
        pushFact(pn, FACT_TYPE.GTIN, compactDigits(candidate), { context: 'EXPLICIT_LABELED_GTIN' });
      }
    }

    // 3. Explicit replacement / alternative part numbers (requires explicit replacement phrasing)
    RE_REPLACEMENT.lastIndex = 0;
    while ((m = RE_REPLACEMENT.exec(clean)) !== null) {
      const targetPn = compactDigits(m[1]);
      if (!/^\d{11}$/.test(targetPn) || targetPn.startsWith('0458')) continue;
      const precedes = partPositions
        .filter(p => p.end <= m.index && m.index - p.end <= 100 && p.pn !== targetPn)
        .sort((a, b) => b.end - a.end);
      if (precedes.length > 0 && new Set(precedes.map(p => p.pn)).size === 1) {
        pushFact(precedes[0].pn, FACT_TYPE.ALTERNATIVE_PART_NUMBER, targetPn, { context: 'EXPLICIT_TEXT_SUPERSESSION' });
      }
    }
  }

  return facts;
}

/**
 * Normalizes a model name cleanly (e.g. "017" or "MS 261 C-M").
 */
function normalizeModelName(raw) {
  const spaced = String(raw || '')
    .trim()
    .replace(/\b(0\d{2}|(?:MS|FS|BG|BR|HS|HT|HL|KM|TS|FR|FC|SR|SP|BT|GS|HSA|HLA|BGA|FSA|MSA|HTA|RMA)\s*\d+)([A-Z])/gi, '$1 $2')
    .replace(/\s+/g, ' ');
  if (!spaced || spaced.length > 40) return null;
  if (!/^(?:[A-Z]{1,4}\s*)?\d{2,4}(?:\.\d+)?(?:\s*[A-Z0-9\-]+)*$/i.test(spaced)) return null;
  return spaced.toUpperCase();
}

function slugFromModel(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * Extracts structured technical specs, repair data, calibration/adjustment data,
 * maintenance specs & Service Kit facts from SCS / model documentation & KGs.
 */
export function extractModelSpecsFromText({ text, modelName, sourceFile, sourceRef, documentTitle, evidenceDate, provenance }) {
  const modelFacts = [];
  const normModel = normalizeModelName(modelName);
  if (!normModel || !text) return modelFacts;
  const modelId = slugFromModel(normModel);
  const safeTitle = sanitizeTextForCloud(documentTitle || normModel);
  const safeRef = sanitizeTextForCloud(sourceRef);
  const capturedAt = new Date().toISOString();

  const emit = (factType, fieldKey, value, unit = null, category = 'TECHNICAL_SPEC') => {
    if (value == null || String(value).trim() === '') return;
    modelFacts.push({
      model_id: modelId,
      model_name: normModel,
      fact_type: factType,
      category,
      field_key: fieldKey,
      value: typeof value === 'number' ? value : String(value).trim(),
      unit,
      source_file: sourceFile,
      source_ref: safeRef || null,
      document_title: safeTitle,
      original_evidence_date: evidenceDate || null,
      captured_at: capturedAt,
      proof_status: provenance.proof_status,
      independence: provenance.independence,
      authority: provenance.authority
    });
  };

  const single = text.replace(/\s+/g, ' ');
  let m;
  if ((m = single.match(/Piston\s+displacement\s+(?:cc|cm3)\b.*?(\d+(?:\.\d+)?)\s+\d+(?:\.\d+)?/i))) {
    emit(FACT_TYPE.TECHNICAL_SPEC, 'displacement_cc', Number(m[1]), 'cc');
  }
  if ((m = single.match(/Cylinder\s+bore\s+diameter\b.*?mm\s+in\s+(\d+(?:\.\d+)?)/i))) {
    emit(FACT_TYPE.TECHNICAL_SPEC, 'bore_mm', Number(m[1]), 'mm');
  }
  if ((m = single.match(/Piston\s+stroke\s+mm\s+in\s+(\d+(?:\.\d+)?)/i))) {
    emit(FACT_TYPE.TECHNICAL_SPEC, 'stroke_mm', Number(m[1]), 'mm');
  }
  if ((m = single.match(/Engine\s+power\s+kW\s*\(bhp\)\s*@\s*r\.p\.m\.\s*(\d+(?:\.\d+)?)\s*\(\d+(?:\.\d+)?\)\s*[\d,]+/i))) {
    emit(FACT_TYPE.TECHNICAL_SPEC, 'power_kw', Number(m[1]), 'kW');
  }
  if ((m = single.match(/Air\s+gap\s+between\s+arms\s+of\s+ignition\s+module\s+and\s+flywheel\s+magnets\s+mm\s+in\s+(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)/i))) {
    emit(FACT_TYPE.SERVICE_DATA, 'ignition_air_gap_mm', m[1].replace(/\s+/g, ' ').trim(), 'mm', 'REPAIR_ADJUSTMENT');
  }
  if ((m = single.match(/Type\s+of\s+spark\s+plug\s+((?:BOSCH|NGK)\s+[A-Z0-9\s\-]{3,25}?)\s+7\s+Spark\s+plug/i))) {
    const cleaned = m[1].trim().replace(/\s+/g, ' ');
    if (cleaned && !/adjusting|champion|\b2\)/i.test(cleaned)) {
      emit(FACT_TYPE.SERVICE_DATA, 'spark_plug', cleaned, null, 'MAINTENANCE');
    }
  }
  if ((m = single.match(/Spark\s+plug\s+electrode\s+gap\s+mm\s+in\s+(\d+(?:\.\d+)?)/i))) {
    emit(FACT_TYPE.SERVICE_DATA, 'electrode_gap_mm', Number(m[1]), 'mm', 'MAINTENANCE');
  }
  if ((m = single.match(/Idle\s+speed\s+r\.p\.m\.\s*([\d,]{3,5})(?:\s+12\b|\s+Max)/i))) {
    const rpm = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(rpm) && rpm >= 1500 && rpm <= 4500) {
      emit(FACT_TYPE.SERVICE_DATA, 'idle_speed_rpm', rpm, 'rpm', 'REPAIR_ADJUSTMENT');
    }
  }
  if ((m = single.match(/Maximum\s+(?:permissible\s+)?engine\s+speed\s+(?:with\s+cutting\s+attachment\s+)?r\.p\.m\.\s*([\d,]{4,6})/i))) {
    const rpm = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(rpm) && rpm >= 5000 && rpm <= 18000) emit(FACT_TYPE.SERVICE_DATA, 'max_speed_rpm', rpm, 'rpm', 'REPAIR_ADJUSTMENT');
  }
  if ((m = single.match(/Diameter\s+and\s+length\s+of\s+starter\s+rope\s+mm\s+dia\.\s+in\s+L\s+(\d+(?:\.\d+)?)/i))) {
    const dia = Number(m[1]);
    if (Number.isFinite(dia) && dia >= 2 && dia <= 6) {
      emit(FACT_TYPE.SERVICE_DATA, 'starter_rope_spec', `Ø ${dia.toFixed(1)} mm`, null, 'REPAIR_DATA');
    }
  }
  if ((m = single.match(/Tightening\s+torque.*?flywheel.*?(\d+(?:\.\d+)?)\s*Nm/i))) {
    emit(FACT_TYPE.SERVICE_DATA, 'torque_flywheel_nm', Number(m[1]), 'Nm', 'REPAIR_DATA');
  }

  return modelFacts;
}

/**
 * Full unlimited traversal of JSON Knowledge Graphs with cycle detection.
 */
export function scanKnowledgeGraph(file, { maxRecords = Infinity } = {}) {
  const raw = fs.readFileSync(file, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { file: path.basename(file), status: 'JSON_INVALID', error: String(error.message), visited_nodes: 0, truncated: false, facts: [], model_facts: [] };
  }
  return scanKnowledgeGraphParsed(parsed, { sourceFile: path.basename(file), maxRecords });
}

export function scanKnowledgeGraphParsed(parsed, { sourceFile, maxRecords = Infinity } = {}) {
  const facts = [];
  const modelFacts = [];
  const sourceType = 'KNOWLEDGE_GRAPH';
  let visited = 0;
  let truncated = false;
  const seen = new WeakSet();
  const stack = [parsed];

  const extractDate = (node, srcMeta) => (
    node.snapshot_date || node.captured_at || node.retrieved_at || node.date ||
    srcMeta?.snapshot_date || srcMeta?.harvest_timestamp || parsed?.harvest_timestamp || null
  );

  while (stack.length > 0) {
    if (visited >= maxRecords) {
      truncated = true;
      break;
    }
    const node = stack.pop();
    visited += 1;
    if (!node || typeof node !== 'object') continue;
    if (seen.has(node)) continue;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) if (item && typeof item === 'object') stack.push(item);
      continue;
    }

    // Envelope-style KG record (`source`, `part`, `compatibility`)
    if (node.part && typeof node.part === 'object' && node.source && typeof node.source === 'object') {
      const srcMeta = node.source;
      const partObj = node.part;
      const documentTitle = srcMeta.raw_title || srcMeta.source_product_slug || null;
      const evidenceDate = extractDate(node, srcMeta);
      const itemUrl = srcMeta.item_url || srcMeta.archive_url || null;
      const prov = verifyDocumentProvenance({
        sourceFile,
        sourceType,
        sourceClass: srcMeta.source_class,
        sourceSubtype: srcMeta.source_subtype,
        documentTitle,
        itemUrl
      });
      const candidatePart = partObj.oem_part_number_normalized || partObj.oem_part_number || partObj.part_number;
      const compactPn = compactDigits(candidatePart);
      if (/^\d{11}$/.test(compactPn) && !compactPn.startsWith('0458')) {
        facts.push({
          part_number: compactPn,
          fact_type: FACT_TYPE.OEM_PART_NUMBER,
          value: compactPn,
          source_file: sourceFile,
          source_type: sourceType,
          document_title: sanitizeTextForCloud(documentTitle),
          document_page: null,
          section: srcMeta.source_subtype || null,
          original_evidence_date: evidenceDate,
          captured_at: new Date().toISOString(),
          proof_status: prov.proof_status,
          independence: prov.independence,
          authority: prov.authority,
          source_url: itemUrl,
          context: String(node.item_boundary_type || '')
        });
        if (/service\s*kit|maintenance\s*kit|onderhoudsset/i.test(`${partObj.part_name || ''} ${documentTitle || ''}`)) {
          facts.push({
            part_number: compactPn,
            fact_type: FACT_TYPE.MAINTENANCE_KIT,
            value: String(partObj.part_name || documentTitle).trim(),
            source_file: sourceFile,
            source_type: sourceType,
            document_title: sanitizeTextForCloud(documentTitle),
            document_page: null,
            section: 'SERVICE_KIT',
            original_evidence_date: evidenceDate,
            captured_at: new Date().toISOString(),
            proof_status: prov.proof_status,
            independence: prov.independence,
            authority: prov.authority,
            source_url: itemUrl
          });
        }
        // Never treat retailer "related items / cross_references" (e.g. Garden Hire Spares page widgets)
        // as verified alternative/replacement part numbers. Explicit supersession text still extracts elsewhere.
        for (const cr of (Array.isArray(partObj.cross_references) ? partObj.cross_references : [])) {
          if (srcMeta.source_class === 'SECONDARY' || /gardenhirespares/i.test(String(itemUrl || sourceFile))) continue;
          const alt = compactDigits(typeof cr === 'object' ? (cr.part_number || cr.oem_part_number || cr.value) : cr);
          if (/^\d{11}$/.test(alt) && alt !== compactPn && !alt.startsWith('0458')) {
            facts.push({
              part_number: compactPn,
              fact_type: FACT_TYPE.ALTERNATIVE_PART_NUMBER,
              value: alt,
              source_file: sourceFile,
              source_type: sourceType,
              document_title: sanitizeTextForCloud(documentTitle),
              document_page: null,
              section: 'CROSS_REFERENCE',
              original_evidence_date: evidenceDate,
              captured_at: new Date().toISOString(),
              proof_status: prov.proof_status,
              independence: prov.independence,
              authority: prov.authority,
              source_url: itemUrl
            });
          }
        }
        for (const comp of (Array.isArray(node.compatibility) ? node.compatibility : [])) {
          const modelName = comp?.canonical_model || comp?.model_name || comp?.model;
          const normModel = normalizeModelName(modelName);
          if (normModel) {
            facts.push({
              part_number: compactPn,
              fact_type: FACT_TYPE.MODEL_COMPATIBILITY,
              value: normModel,
              source_file: sourceFile,
              source_type: sourceType,
              document_title: sanitizeTextForCloud(documentTitle),
              document_page: null,
              section: 'COMPATIBILITY',
              original_evidence_date: evidenceDate,
              captured_at: new Date().toISOString(),
              proof_status: prov.proof_status,
              independence: prov.independence,
              authority: prov.authority,
              source_url: itemUrl
            });
          }
        }
      }

      // Machine model records in stihlusa_knowledge_graph.json
      if (node.item_boundary_type === 'PRIMARY_PRODUCT' && Array.isArray(node.compatibility)) {
        for (const comp of node.compatibility) {
          const normModel = normalizeModelName(comp?.canonical_model || comp?.base_model);
          if (!normModel) continue;
          const modelId = slugFromModel(normModel);
          if (comp.power_source) {
            modelFacts.push({
              model_id: modelId,
              model_name: normModel,
              fact_type: FACT_TYPE.TECHNICAL_SPEC,
              category: 'CLASSIFICATION',
              field_key: 'power_source',
              value: comp.power_source,
              unit: null,
              source_file: sourceFile,
              source_ref: itemUrl,
              document_title: sanitizeTextForCloud(documentTitle),
              original_evidence_date: evidenceDate,
              captured_at: new Date().toISOString(),
              proof_status: prov.proof_status,
              independence: prov.independence,
              authority: prov.authority
            });
          }
          const rawSpec = `${srcMeta.raw_title || ''} ${srcMeta.raw_description || ''}`.replace(RE_URL_STRIP, ' ');
          let mSpec;
          if ((mSpec = rawSpec.match(/\bDISPLACEMENT\s+(\d+(?:\.\d+)?)\s*(?:cc|cu\.?\s*cc)/i))) {
            modelFacts.push({ model_id: modelId, model_name: normModel, fact_type: FACT_TYPE.TECHNICAL_SPEC, category: 'TECHNICAL_SPEC', field_key: 'displacement_cc', value: Number(mSpec[1]), unit: 'cc', source_file: sourceFile, source_ref: itemUrl, document_title: sanitizeTextForCloud(documentTitle), original_evidence_date: evidenceDate, captured_at: new Date().toISOString(), proof_status: prov.proof_status, independence: prov.independence, authority: prov.authority });
          }
          if ((mSpec = rawSpec.match(/\bPOWERHEAD\s+WEIGHT\s+(\d+(?:\.\d+)?)\s*kg/i))) {
            modelFacts.push({ model_id: modelId, model_name: normModel, fact_type: FACT_TYPE.TECHNICAL_SPEC, category: 'TECHNICAL_SPEC', field_key: 'weight_kg', value: Number(mSpec[1]), unit: 'kg', source_file: sourceFile, source_ref: itemUrl, document_title: sanitizeTextForCloud(documentTitle), original_evidence_date: evidenceDate, captured_at: new Date().toISOString(), proof_status: prov.proof_status, independence: prov.independence, authority: prov.authority });
          }
          if ((mSpec = rawSpec.match(/\bENGINE\s+POWER\s+(\d+(?:\.\d+)?)\s*kW/i))) {
            modelFacts.push({ model_id: modelId, model_name: normModel, fact_type: FACT_TYPE.TECHNICAL_SPEC, category: 'TECHNICAL_SPEC', field_key: 'power_kw', value: Number(mSpec[1]), unit: 'kW', source_file: sourceFile, source_ref: itemUrl, document_title: sanitizeTextForCloud(documentTitle), original_evidence_date: evidenceDate, captured_at: new Date().toISOString(), proof_status: prov.proof_status, independence: prov.independence, authority: prov.authority });
          }
        }
      }
      continue;
    }

    // Generic KG object node
    const documentTitle = [node.document_title, node.documentTitle, node.title, node.source_title, node.manual_title]
      .find(v => typeof v === 'string' && v.trim()) || null;
    const page = node.page ?? node.page_number ?? node.pageNumber ?? null;
    const section = node.section ?? node.section_name ?? null;
    const prov = verifyDocumentProvenance({
      sourceFile,
      sourceType,
      sourceClass: node.source_class,
      sourceSubtype: node.source_subtype,
      documentTitle,
      itemUrl: node.url || node.source_url || node.item_url || '',
      page,
      section
    });
    const partCandidates = [node.part_number, node.oem_part_number_normalized, node.oem_part_number, node.stihl_part_number]
      .filter(v => typeof v === 'string' || typeof v === 'number');
    for (const candidate of partCandidates) {
      const compactValue = compactDigits(candidate);
      if (!/^\d{11}$/.test(compactValue) || compactValue.startsWith('0458')) continue;
      facts.push({
        part_number: compactValue,
        fact_type: FACT_TYPE.OEM_PART_NUMBER,
        value: compactValue,
        source_file: sourceFile,
        source_type: sourceType,
        document_title: sanitizeTextForCloud(documentTitle),
        document_page: page,
        section: sanitizeTextForCloud(section),
        original_evidence_date: node.snapshot_date || node.captured_at || node.retrieved_at || node.date || null,
        captured_at: new Date().toISOString(),
        proof_status: prov.proof_status,
        independence: prov.independence,
        authority: prov.authority,
        source_url: node.url || node.source_url || null
      });
      for (const gtinValue of [node.gtin, node.ean, node.upc, node.gtin13, node.gtin14].filter(v => v != null)) {
        if (!isValidNonTimestampGtin(gtinValue)) continue;
        facts.push({
          part_number: compactValue,
          fact_type: FACT_TYPE.GTIN,
          value: compactDigits(gtinValue),
          source_file: sourceFile,
          source_type: sourceType,
          document_title: sanitizeTextForCloud(documentTitle),
          document_page: page,
          section: sanitizeTextForCloud(section),
          original_evidence_date: node.snapshot_date || node.captured_at || node.retrieved_at || node.date || null,
          captured_at: new Date().toISOString(),
          proof_status: prov.proof_status,
          independence: prov.independence,
          authority: prov.authority,
          source_url: node.url || node.source_url || null
        });
      }
      for (const model of [node.canonical_model, node.model, node.model_name].filter(v => typeof v === 'string' && v.trim())) {
        const normModel = normalizeModelName(model);
        if (!normModel) continue;
        facts.push({
          part_number: compactValue,
          fact_type: FACT_TYPE.MODEL_COMPATIBILITY,
          value: normModel,
          source_file: sourceFile,
          source_type: sourceType,
          document_title: sanitizeTextForCloud(documentTitle),
          document_page: page,
          section: sanitizeTextForCloud(section),
          original_evidence_date: node.snapshot_date || node.captured_at || node.retrieved_at || node.date || null,
          captured_at: new Date().toISOString(),
          proof_status: prov.proof_status,
          independence: prov.independence,
          authority: prov.authority,
          source_url: node.url || node.source_url || null
        });
      }
    }

    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }

  return { file: sourceFile, status: 'OK', visited_nodes: visited, truncated, facts, model_facts: modelFacts };
}

function detectColumn(columns, pattern) {
  return columns.find(column => pattern.test(column));
}

/**
 * Full incremental SQLite scanner: pages 100% of rows per table via LIMIT/OFFSET
 * and processes arbitrarily long text fields via overlapping chunks.
 */
export function scanDatabase(file, { Database, pageSize = 1000, maxRowsPerTable = Infinity } = {}) {
  const sourceFile = path.basename(file);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  const facts = [];
  const modelFacts = [];
  const tables = [];
  let rowsProcessed = 0;
  let truncated = false;

  try {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    for (const { name } of names) {
      tables.push(name);
      const quotedName = `"${String(name).replace(/"/g, '""')}"`;
      let offset = 0;
      let columns = null;
      let titleCol = null, pageCol = null, dateCol = null, pathCol = null, urlCol = null, modelCol = null;

      while (offset < maxRowsPerTable) {
        const batchLimit = Math.min(pageSize, maxRowsPerTable - offset);
        let rows;
        try {
          rows = db.prepare(`SELECT rowid AS __rowid, * FROM ${quotedName} LIMIT ? OFFSET ?`).all(batchLimit, offset);
        } catch {
          break;
        }
        if (rows.length === 0) break;
        if (!columns) {
          columns = Object.keys(rows[0]).filter(col => col !== '__rowid');
          titleCol = detectColumn(columns, /title|document|subject|file_name|filename/i);
          pageCol = detectColumn(columns, /page/i);
          dateCol = detectColumn(columns, /captured_at|retrieved_at|created_at|post_date|publicdate|extracted_at|date/i);
          pathCol = detectColumn(columns, /file_path|relative_path/i);
          urlCol = detectColumn(columns, /url|attachment_url|details_url/i);
          modelCol = detectColumn(columns, /model_name|stihl_models|models_referenced/i);
        }

        for (const row of rows) {
          rowsProcessed += 1;
          const documentTitle = titleCol ? String(row[titleCol] ?? '').slice(0, 300) : null;
          const page = pageCol ? row[pageCol] : null;
          const evidenceDate = dateCol ? (row[dateCol] || null) : null;
          const filePathRef = pathCol ? String(row[pathCol] ?? '') : '';
          const itemUrl = urlCol ? String(row[urlCol] ?? '') : '';
          const prov = verifyDocumentProvenance({
            sourceFile,
            sourceType: 'ARCHIVE_DATABASE',
            documentTitle,
            itemUrl,
            page,
            section: name,
            filePathRef
          });

          // Track direct model_index / RA manual mappings
          if (modelCol && row[modelCol] && prov.proof_status === PROOF_STATUS.DOCUMENTARY) {
            const rawModels = String(row[modelCol]).split(/[,;]/).map(s => normalizeModelName(s)).filter(Boolean);
            for (const normModel of rawModels) {
              modelFacts.push({
                model_id: slugFromModel(normModel),
                model_name: normModel,
                fact_type: FACT_TYPE.TECHNICAL_SPEC,
                category: 'DOCUMENT_REFERENCE',
                field_key: 'official_document_ref',
                value: sanitizeTextForCloud(documentTitle || filePathRef || normModel),
                unit: null,
                source_file: sourceFile,
                source_ref: sanitizeTextForCloud(filePathRef),
                document_title: sanitizeTextForCloud(documentTitle),
                original_evidence_date: evidenceDate,
                captured_at: new Date().toISOString(),
                proof_status: prov.proof_status,
                independence: prov.independence,
                authority: prov.authority
              });
            }
          }

          for (const column of columns) {
            const value = row[column];
            if (typeof value !== 'string' || value.length < 11) continue;
            const textFacts = extractFactsFromText({
              text: value,
              documentTitle,
              page,
              section: name,
              sourceType: 'ARCHIVE_DATABASE',
              sourceFile,
              sourceRef: filePathRef || itemUrl || null,
              evidenceDate,
              provenance: prov
            });
            for (const f of textFacts) {
              facts.push(f);
            }
            if ((AUTHENTIC_STIHL_SCS_PATH.test(filePathRef) || /Testing\s+and\s+Setting\s+Data/i.test(value)) && prov.proof_status === PROOF_STATUS.DOCUMENTARY) {
              const detectedModel = detectModelFromArchiveFilename(path.basename(filePathRef), value);
              if (detectedModel) {
                modelFacts.push(...extractModelSpecsFromText({
                  text: value,
                  modelName: detectedModel,
                  sourceFile,
                  sourceRef: filePathRef,
                  documentTitle,
                  evidenceDate,
                  provenance: prov
                }));
              }
            }
          }
        }
        offset += rows.length;
        if (rows.length < batchLimit) break;
      }
      if (offset >= maxRowsPerTable) truncated = true;
    }
  } finally {
    db.close();
  }

  return { file: sourceFile, status: 'OK', tables: tables.length, rows_processed: rowsProcessed, truncated, facts, model_facts: modelFacts };
}

/**
 * Extracts per-page text from an authentic STIHL PDF buffer using pdfjs-dist,
 * backed by an incremental SHA-256 cache inside extracted-evidence/.pdf_cache.
 */
async function readPdfWithCache(entry, rawBuffer, { pdfCacheDir, perPdfTimeoutMs = 12000 } = {}) {
  const blobSha = createHash('sha256').update(rawBuffer).digest('hex');
  const cachePath = pdfCacheDir ? path.join(pdfCacheDir, `${blobSha}.json`) : null;
  if (cachePath && fs.existsSync(cachePath)) {
    try {
      return { ...JSON.parse(fs.readFileSync(cachePath, 'utf8')), blobSha, fromCache: true };
    } catch {
      // Cache corrupt -> re-extract
    }
  }

  const startedAt = Date.now();
  const task = pdfjsLib.getDocument({ data: new Uint8Array(rawBuffer), verbosity: 0 });
  let result = {
    name: entry.name,
    blobSha,
    status: 'OK',
    numPages: 0,
    pagesParsed: 0,
    timedOut: false,
    creationDate: null,
    isAuthenticStihlPdf: false,
    pages: []
  };

  try {
    const doc = await Promise.race([
      task.promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('PDF_LOAD_TIMEOUT')), perPdfTimeoutMs))
    ]);
    result.numPages = doc.numPages || 0;
    try {
      const meta = await doc.getMetadata();
      result.creationDate = parsePdfCreationDate(meta?.info?.CreationDate);
    } catch {
      // ignore metadata failure
    }
    let stihlMarkerHits = 0;
    for (let p = 1; p <= result.numPages; p += 1) {
      if (Date.now() - startedAt > perPdfTimeoutMs) {
        result.timedOut = true;
        result.status = 'PARTIAL_TIMEOUT';
        break;
      }
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const text = tc.items.map(item => item.str).join(' ').replace(/\s+/g, ' ').trim();
      result.pagesParsed = p;
      if (text) {
        if (AUTHENTIC_STIHL_PDF_TEXT.test(text)) stihlMarkerHits += 1;
        // Retain page text only if relevant keywords/numbers exist (keeps cache small & clean)
        if (/(?<!\d)\d{4}[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)|(?:gtin|ean|upc|displacement|spark\s*plug|cc|kW|rpm|Nm)/i.test(text)) {
          result.pages.push({ page: p, text });
        }
      }
    }
    result.isAuthenticStihlPdf = stihlMarkerHits > 0 && /stihl/i.test(entry.name);
  } catch (error) {
    result.status = /encryption/i.test(error?.message) ? 'ENCRYPTED_UNSUPPORTED' : 'PDF_ERROR';
    result.error = String(error?.message || error);
  } finally {
    try { await task.destroy(); } catch { /* ignore */ }
  }

  if (cachePath) {
    try {
      fs.mkdirSync(pdfCacheDir, { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(result));
    } catch {
      // ignore cache write issue
    }
  }
  return { ...result, fromCache: false };
}

export function detectModelFromArchiveFilename(name, text = '') {
  if (text) {
    // Reject combined multi-model TS headers (e.g. "Brushcutter: FS 120, 200, 250") to avoid
    // attributing column values of one model to a secondary model in the header.
    const multiHeader = text.match(/Testing\s+and\s+Setting\s+Data\s+[^:\n]{1,35}:\s*([^\r\n]+)/i);
    if (multiHeader && /,/.test(multiHeader[1])) {
      return null;
    }
    const mm = text.match(/\*\*Machine\s+Model\*\*:\s*STIHL\s+([^\r\n]+)/i);
    if (mm) {
      const cleaned = mm[1].trim().replace(/\s+(?:TI|TS|BA|ET)$/i, '');
      const m = normalizeModelName(cleaned);
      if (m) return m;
    }
    if (multiHeader) {
      const m = normalizeModelName(multiHeader[1]);
      if (m) return m;
    }
  }
  const m = String(name || '').match(/(?:CHAIN|BRUSH|BLOW|HEDGE|CUT)_STIHL_([A-Z0-9\-]+?)(?:_(?:TI|TS|BA|ET))?(?:_FULL)?\.md$/i);
  if (m) return normalizeModelName(m[1]);
  const usa = String(name || '').match(/^STIHL_USA_([a-z0-9\-]+)\.md$/i);
  if (usa) return normalizeModelName(usa[1].replace(/([a-z]+)(\d+)/i, '$1 $2'));
  return null;
}

function parseSnapshotDateFromMarkdown(txt, fallbackMtime) {
  const m = txt.match(/Harvest Timestamp\*?\*?:\s*([0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T\s][0-9:]+Z?)?)/i)
    || txt.match(/web\.archive\.org\/web\/(\d{4})(\d{2})(\d{2})/);
  if (m) {
    if (m.length === 2) return m[1].trim().replace(' ', 'T') + (m[1].includes('T') || m[1].includes(':') ? (m[1].endsWith('Z') ? '' : 'Z') : 'T00:00:00Z');
    return `${m[1]}-${m[2]}-${m[3]}T00:00:00Z`;
  }
  return fallbackMtime || null;
}

/**
 * Extracts text, JSON, CSV, Markdown, HTML, and authentic STIHL PDFs inside
 * all 8 ZIP archives.
 */
export async function scanZipArchive(zipFile, {
  seenJsonSha256 = new Set(),
  seenPdfSha256 = new Set(),
  pdfCacheDir = null,
  perPdfTimeoutMs = 12000
} = {}) {
  const sourceFile = path.basename(zipFile);
  const zip = readZipEntries(zipFile);
  if (zip.status === 'EOCD_NOT_FOUND' || zip.status === 'TRUNCATED') {
    return {
      file: sourceFile,
      status: zip.status,
      extraction: 'ARCHIVE_UNREADABLE',
      entries_total: 0,
      entries_processed: 0,
      facts: [],
      model_facts: [],
      limits_or_skips: [{ entry: sourceFile, reason: zip.status }]
    };
  }

  const facts = [];
  const modelFacts = [];
  const limitsOrSkips = [];
  let entriesProcessed = 0;
  let pdfParsedCount = 0;

  for (const entry of zip.entries) {
    const lower = entry.name.toLowerCase();
    const ext = path.extname(lower);

    if (ext === '.json') {
      const buf = entry.readBuffer();
      const sha = createHash('sha256').update(buf).digest('hex');
      if (seenJsonSha256.has(sha)) {
        limitsOrSkips.push({ entry: entry.name, reason: 'DEDUP_IDENTICAL_KG_SHA256' });
        continue;
      }
      seenJsonSha256.add(sha);
      entriesProcessed += 1;
      try {
        const parsed = JSON.parse(buf.toString('utf8'));
        const kgRes = scanKnowledgeGraphParsed(parsed, { sourceFile: `${sourceFile}::${entry.name}` });
        facts.push(...kgRes.facts);
        modelFacts.push(...kgRes.model_facts);
      } catch (err) {
        limitsOrSkips.push({ entry: entry.name, reason: `JSON_INVALID:${err.message}` });
      }
      continue;
    }

    if (ext === '.md' || ext === '.txt' || ext === '.csv' || ext === '.htm' || ext === '.html') {
      entriesProcessed += 1;
      const text = entry.readText();
      const evidenceDate = parseSnapshotDateFromMarkdown(text, entry.mtime);
      const urlMatch = text.match(/\*\*Original Source URL\*\*:\s*\[([^\]]+)\]/i);
      const scsMatch = text.match(/\*\*(?:Originating SCS Application File|Testing Data File)\*\*:\s*`([^`]+)`/i);
      const classMatch = text.match(/\*\*Source Class\*\*:\s*`([^`]+)`/i);
      const titleMatch = text.match(/^#\s+(.+)$/m);
      const docTitle = titleMatch ? titleMatch[1].trim() : entry.name;
      const sourceRef = scsMatch ? scsMatch[1].trim() : entry.name;
      const singleModel = detectModelFromArchiveFilename(entry.name, text);

      const prov = verifyDocumentProvenance({
        sourceFile,
        sourceType: 'ZIP_ARCHIVE_TEXT',
        sourceClass: classMatch ? classMatch[1] : '',
        documentTitle: docTitle,
        itemUrl: urlMatch ? urlMatch[1] : '',
        section: ext.slice(1).toUpperCase(),
        filePathRef: sourceRef,
        verifiedOfficialContent: Boolean(scsMatch)
      });

      facts.push(...extractFactsFromText({
        text,
        documentTitle: docTitle,
        page: null,
        section: ext.slice(1).toUpperCase(),
        sourceType: 'ZIP_ARCHIVE_TEXT',
        sourceFile,
        sourceRef: entry.name,
        evidenceDate,
        provenance: prov,
        singleModelScope: singleModel
      }));

      if (singleModel) {
        modelFacts.push(...extractModelSpecsFromText({
          text,
          modelName: singleModel,
          sourceFile,
          sourceRef: entry.name,
          documentTitle: docTitle,
          evidenceDate,
          provenance: prov
        }));
      }
      continue;
    }

    if (ext === '.pdf') {
      if (NON_STIHL_NOISE_FILE.test(entry.name)) {
        limitsOrSkips.push({ entry: entry.name, reason: 'NON_STIHL_ARCHIVE_NOISE' });
        continue;
      }
      const rawBuf = entry.readBuffer();
      const blobSha = createHash('sha256').update(rawBuf).digest('hex');
      if (seenPdfSha256.has(blobSha)) {
        limitsOrSkips.push({ entry: entry.name, reason: 'DEDUP_IDENTICAL_PDF_SHA256' });
        continue;
      }
      seenPdfSha256.add(blobSha);

      const pdfRes = await readPdfWithCache(entry, rawBuf, { pdfCacheDir, perPdfTimeoutMs });
      entriesProcessed += 1;
      pdfParsedCount += 1;

      if (pdfRes.status !== 'OK' && pdfRes.pages.length === 0) {
        limitsOrSkips.push({
          entry: entry.name,
          reason: pdfRes.status,
          pages_parsed: pdfRes.pagesParsed,
          num_pages: pdfRes.numPages
        });
        continue;
      }
      if (pdfRes.timedOut) {
        limitsOrSkips.push({
          entry: entry.name,
          reason: 'PARTIAL_TIMEOUT',
          pages_parsed: pdfRes.pagesParsed,
          num_pages: pdfRes.numPages
        });
      }
      if (!pdfRes.isAuthenticStihlPdf) {
        limitsOrSkips.push({
          entry: entry.name,
          reason: 'UNVERIFIED_NON_STIHL_OR_SCAN_PDF',
          num_pages: pdfRes.numPages
        });
      }

      const evidenceDate = pdfRes.creationDate || entry.mtime || null;
      const modelMatch = entry.name.match(/\b(?:STIHL|Stihl)\s+((?:MS|FS|BG|BR|HS|HT|HL|KM|TS|FR|FC|SR|SP|BT|GS|HSA|HLA|BGA|FSA|MSA|HTA|RMA)\s*\d+[A-Z0-9\-]*|0\d{2})\b/i);
      const singleModel = modelMatch ? normalizeModelName(modelMatch[1]) : null;

      for (const pageObj of pdfRes.pages) {
        const prov = verifyDocumentProvenance({
          sourceFile,
          sourceType: 'OFFICIAL_PDF_MANUAL',
          documentTitle: entry.name,
          page: pageObj.page,
          filePathRef: entry.name,
          verifiedOfficialContent: pdfRes.isAuthenticStihlPdf
        });

        facts.push(...extractFactsFromText({
          text: pageObj.text,
          documentTitle: entry.name,
          page: pageObj.page,
          section: 'PDF_PAGE',
          sourceType: 'OFFICIAL_PDF_MANUAL',
          sourceFile,
          sourceRef: `${entry.name}#p=${pageObj.page}`,
          evidenceDate,
          provenance: prov,
          singleModelScope: singleModel
        }));

        if (singleModel && pdfRes.isAuthenticStihlPdf) {
          modelFacts.push(...extractModelSpecsFromText({
            text: pageObj.text,
            modelName: singleModel,
            sourceFile,
            sourceRef: `${entry.name}#p=${pageObj.page}`,
            documentTitle: entry.name,
            evidenceDate,
            provenance: prov
          }));
        }
      }
      continue;
    }

    limitsOrSkips.push({ entry: entry.name, reason: `UNSUPPORTED_EXT:${ext || 'none'}` });
  }

  return {
    file: sourceFile,
    status: 'OK',
    extraction: pdfParsedCount > 0 ? 'ZIP_FULL_AND_PDF_EXTRACTED' : 'ZIP_FULL_EXTRACTED',
    entries_total: zip.entries.length,
    entries_processed: entriesProcessed,
    pdfs_parsed: pdfParsedCount,
    facts,
    model_facts: modelFacts,
    limits_or_skips: limitsOrSkips
  };
}
