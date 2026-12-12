#!/usr/bin/env node
/**
 * scripts/stihl_knowledge_bank.mjs
 *
 * Wave 8I — build, verify and extract the shared STIHL knowledge bank.
 *
 * Run this on the workstation that holds the archives. The originals are only
 * read; every copy, hash and derived fact is written under
 * `<source>/stihl-knowledge-bank`.
 *
 * Commands
 *   plan      show what will be copied, without writing (default)
 *   build     create the five folders, copy the 15 archives plus the recovery
 *             report, hash them and write manifest.json
 *   verify    re-hash every bank file and report drift or absence
 *   extract   derive part evidence (part number, GTIN, model, spec, service)
 *             from the knowledge graphs and SQLite databases, with provenance
 *   report    write a Markdown summary of manifest + extraction
 *
 * Examples
 *   node scripts/stihl_knowledge_bank.mjs plan --source "C:\Users\GelliusSnippe\.agents"
 *   node scripts/stihl_knowledge_bank.mjs build --source "C:\Users\GelliusSnippe\.agents"
 *   node scripts/stihl_knowledge_bank.mjs extract --root "C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank"
 *   node scripts/stihl_knowledge_bank.mjs verify  --root "C:\Users\GelliusSnippe\.agents\stihl-knowledge-bank"
 *
 * Archives are never unpacked into the bank or the repository. ZIP files get an
 * inventory (entry count and names) only; serving manual scans is not allowed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import {
  BANK_LAYOUT,
  EVIDENCE_FILE,
  KNOWLEDGE_BANK_ENV,
  MANIFEST_FILE,
  RECOVERY_REPORT_FILE,
  REQUESTED_KNOWLEDGE_FILES,
  WINDOWS_AGENT_ROOT,
  isWindowsStylePath,
  knowledgeFileCategory,
  resolveKnowledgeBank
} from '../src/knowledge/KnowledgeBankPath.js';
import {
  EVIDENCE_SCHEMA,
  FACT_TYPE,
  INDEPENDENCE,
  MANIFEST_SCHEMA,
  PROOF_STATUS,
  validateEvidenceRecord
} from '../src/knowledge/SharedKnowledgeBank.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const argv = process.argv.slice(2);
const command = (argv.find(value => !value.startsWith('--')) || 'plan').toLowerCase();
const flag = name => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};
const has = name => argv.includes(`--${name}`);
const json = has('json');

function fail(message, code = 2) {
  if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(message);
  process.exit(code);
}

function sha256(file) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function* walk(dir, skip = []) {
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (skip.some(prefix => absolute === prefix || absolute.startsWith(`${prefix}${path.sep}`))) continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        stack.push(absolute);
        continue;
      }
      if (entry.isFile()) yield absolute;
    }
  }
}

function ensureLayout(root) {
  for (const dir of Object.values(BANK_LAYOUT)) fs.mkdirSync(path.join(root, dir), { recursive: true });
}

function locateSources(sourceRoot) {
  const wanted = new Map([...REQUESTED_KNOWLEDGE_FILES, RECOVERY_REPORT_FILE].map(name => [name.toLowerCase(), []]));
  for (const absolute of walk(sourceRoot, [path.join(sourceRoot, 'stihl-knowledge-bank')])) {
    const name = path.basename(absolute);
    const bucket = wanted.get(name.toLowerCase());
    if (bucket) bucket.push({ absolute, relative: path.relative(sourceRoot, absolute) });
  }
  const found = new Map();
  for (const [name, hits] of wanted) {
    if (hits.length === 0) continue;
    hits.sort((a, b) => a.relative.length - b.relative.length);
    found.set(name, hits);
  }
  return found;
}

function buildManifest({ sourceRoot, bankRoot, dryRun = false }) {
  const found = locateSources(sourceRoot);
  const files = [];
  const report = [];
  const duplicates = [];
  for (const name of [...REQUESTED_KNOWLEDGE_FILES, RECOVERY_REPORT_FILE]) {
    const hits = found.get(name.toLowerCase()) || [];
    if (hits.length === 0) {
      report.push({ file: name, found: false, required: name !== RECOVERY_REPORT_FILE });
      continue;
    }
    const primary = hits[0];
    const category = knowledgeFileCategory(name);
    const relativePath = path.join(category, name);
    const destination = path.join(bankRoot, relativePath);
    const sourceHash = sha256(primary.absolute);
    const isArchive = name.toLowerCase().endsWith('.zip');
    const entry = {
      name,
      category,
      relative_path: relativePath.split(path.sep).join('/'),
      requested: name !== RECOVERY_REPORT_FILE,
      source_path: primary.absolute,
      source_relative_path: primary.relative,
      source_mtime: fs.statSync(primary.absolute).mtime.toISOString(),
      size_bytes: fs.statSync(primary.absolute).size,
      sha256: sourceHash,
      extraction: isArchive ? 'ARCHIVE_INVENTORY_ONLY' : 'PENDING',
      duplicates: hits.slice(1).map(hit => ({
        path: hit.absolute,
        relative: hit.relative,
        size_bytes: fs.statSync(hit.absolute).size,
        sha256: sha256(hit.absolute)
      }))
    };
    const identicalDuplicates = entry.duplicates.filter(dup => dup.sha256 === sourceHash).length;
    if (entry.duplicates.length > 0) {
      duplicates.push({
        file: name,
        copies: hits.length,
        identical: identicalDuplicates,
        different_content: entry.duplicates.length - identicalDuplicates,
        keeper: primary.absolute,
        others: entry.duplicates.map(dup => dup.path)
      });
    }
    if (!dryRun) {
      ensureLayout(bankRoot);
      if (fs.existsSync(destination)) {
        const existingHash = sha256(destination);
        if (existingHash === sourceHash) {
          entry.copy_status = 'ALREADY_PRESENT_IDENTICAL';
        } else {
          fs.copyFileSync(primary.absolute, destination);
          entry.copy_status = 'REPLACED_STALE_COPY';
        }
      } else {
        fs.copyFileSync(primary.absolute, destination);
        entry.copy_status = 'COPIED';
      }
    } else {
      entry.copy_status = 'DRY_RUN';
    }
    files.push(entry);
    report.push({ file: name, found: true, relative_path: entry.relative_path, size_bytes: entry.size_bytes, sha256: sourceHash });
  }
  const manifest = {
    schema_version: MANIFEST_SCHEMA,
    generated_at: new Date().toISOString(),
    source_root: sourceRoot,
    bank_root: bankRoot,
    originals_modified: false,
    requested_files: REQUESTED_KNOWLEDGE_FILES,
    files,
    found: files.filter(entry => entry.requested).length,
    required_total: REQUESTED_KNOWLEDGE_FILES.length,
    recovery_report_present: files.some(entry => entry.name === RECOVERY_REPORT_FILE),
    duplicates
  };
  return { manifest, report };
}

function readZipInventory(file, maxEntries = 500) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLength = Math.min(size, 66000);
    const tail = Buffer.alloc(tailLength);
    fs.readSync(fd, tail, 0, tailLength, size - tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return { status: 'EOCD_NOT_FOUND', entries: null };
    const declared = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > size) return { status: 'TRUNCATED', entries: null };
    const cd = Buffer.alloc(cdSize);
    if (cdSize > 0) fs.readSync(fd, cd, 0, cdSize, cdOffset);
    let cursor = 0;
    let count = 0;
    let uncompressed = 0;
    const names = [];
    while (cursor + 46 <= cd.length && count < maxEntries && cd.readUInt32LE(cursor) === 0x02014b50) {
      const nameLength = cd.readUInt16LE(cursor + 28);
      const extraLength = cd.readUInt16LE(cursor + 30);
      const commentLength = cd.readUInt16LE(cursor + 32);
      uncompressed += cd.readUInt32LE(cursor + 24);
      names.push(cd.toString('utf8', cursor + 46, cursor + 46 + nameLength));
      count += 1;
      cursor += 46 + nameLength + extraLength + commentLength;
    }
    return {
      status: count === declared ? 'OK' : 'ENTRY_COUNT_MISMATCH',
      declared_entries: declared,
      entries_read: count,
      uncompressed_bytes: uncompressed,
      sample: names.slice(0, 200)
    };
  } finally {
    fs.closeSync(fd);
  }
}

const OFFICIAL_DOCUMENT = /stihl|andreas stihl|ersatzteilliste|teileliste|service manual|werkstatthandbuch|betriebsanleitung|montageanleitung|parts list|iPL/i;

/**
 * Provenance decides the proof status. A fact is only documentary when the
 * source names an official STIHL publication and gives a page or section.
 * Everything else stays an unverified source fact.
 */
function classifyProvenance({ documentTitle, page, section, sourceType }) {
  if (sourceType === 'MARKETPLACE_LISTING') {
    return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.MARKETPLACE_DERIVED };
  }
  const label = `${documentTitle || ''} ${section || ''}`;
  if (OFFICIAL_DOCUMENT.test(label) && (page != null && String(page).trim() !== '')) {
    return { proof_status: PROOF_STATUS.DOCUMENTARY, independence: INDEPENDENCE.INDEPENDENT };
  }
  return { proof_status: PROOF_STATUS.UNVERIFIED, independence: INDEPENDENCE.INDEPENDENT };
}

function extractFactsFromText({ text, documentTitle, page, section, sourceType, sourceFile, evidenceDate }) {
  const facts = [];
  if (!text || typeof text !== 'string') return facts;
  const provenance = classifyProvenance({ documentTitle, page, section, sourceType });
  const push = (factType, value) => {
    facts.push({
      part_number: null,
      fact_type: factType,
      value,
      source_file: sourceFile,
      source_type: sourceType,
      document_title: documentTitle || null,
      document_page: page ?? null,
      section: section || null,
      original_evidence_date: evidenceDate || null,
      captured_at: new Date().toISOString(),
      proof_status: provenance.proof_status,
      independence: provenance.independence
    });
  };
  const partNumber = /(?<!\d)(\d{4})[\s.\-]?(\d{3})[\s.\-]?(\d{4})(?!\d)/g;
  const gtin = /(?<!\d)(\d{13,14})(?!\d)/g;
  for (const match of text.matchAll(partNumber)) {
    push(FACT_TYPE.OEM_PART_NUMBER, `${match[1]}${match[2]}${match[3]}`);
  }
  for (const match of text.matchAll(gtin)) {
    const value = match[1];
    if (validateGtin(value).valid) push(FACT_TYPE.GTIN, value);
  }
  return facts;
}

function scanKnowledgeGraph(file, { maxRecords = 20000 } = {}) {
  const raw = fs.readFileSync(file, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { file: path.basename(file), status: 'JSON_INVALID', error: String(error.message), facts: [] };
  }
  const facts = [];
  const sourceFile = path.basename(file);
  const sourceType = 'KNOWLEDGE_GRAPH';
  let visited = 0;
  const stack = [parsed];
  while (stack.length > 0 && visited < maxRecords) {
    const node = stack.pop();
    visited += 1;
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) if (item && typeof item === 'object') stack.push(item);
      continue;
    }
    const documentTitle = [node.document_title, node.documentTitle, node.title, node.source_title, node.manual_title]
      .find(value => typeof value === 'string' && value.trim()) || null;
    const page = node.page ?? node.page_number ?? node.pageNumber ?? null;
    const section = node.section ?? node.section_name ?? null;
    const partCandidates = [
      node.part_number,
      node.oem_part_number_normalized,
      node.oem_part_number,
      node.stihl_part_number
    ].filter(value => typeof value === 'string' || typeof value === 'number');
    for (const candidate of partCandidates) {
      const compactValue = String(candidate).replace(/\D/g, '');
      if (!/^\d{11}$/.test(compactValue)) continue;
      const provenance = classifyProvenance({ documentTitle, page, section, sourceType });
      facts.push({
        part_number: compactValue,
        fact_type: FACT_TYPE.OEM_PART_NUMBER,
        value: compactValue,
        source_file: sourceFile,
        source_type: sourceType,
        document_title: documentTitle,
        document_page: page,
        section,
        original_evidence_date: node.captured_at || node.retrieved_at || node.date || null,
        captured_at: new Date().toISOString(),
        proof_status: provenance.proof_status,
        independence: provenance.independence,
        source_url: node.url || node.source_url || null,
        context: String(node.item_boundary_type || node.record_type || '')
      });
      const gtinValues = [node.gtin, node.ean, node.upc, node.gtin13, node.gtin14]
        .filter(value => value != null);
      for (const gtinValue of gtinValues) {
        const normalized = String(gtinValue).replace(/\D/g, '');
        if (!validateGtin(normalized).valid) continue;
        facts.push({
          part_number: compactValue,
          fact_type: FACT_TYPE.GTIN,
          value: normalized,
          source_file: sourceFile,
          source_type: sourceType,
          document_title: documentTitle,
          document_page: page,
          section,
          original_evidence_date: node.captured_at || node.retrieved_at || node.date || null,
          captured_at: new Date().toISOString(),
          proof_status: provenance.proof_status,
          independence: provenance.independence,
          source_url: node.url || node.source_url || null,
          context: 'GTIN'
        });
      }
      const models = [node.canonical_model, node.model, node.model_name].filter(value => typeof value === 'string' && value.trim());
      for (const model of models) {
        facts.push({
          part_number: compactValue,
          fact_type: FACT_TYPE.MODEL_COMPATIBILITY,
          value: model.trim(),
          source_file: sourceFile,
          source_type: sourceType,
          document_title: documentTitle,
          document_page: page,
          section,
          original_evidence_date: node.captured_at || node.retrieved_at || node.date || null,
          captured_at: new Date().toISOString(),
          proof_status: provenance.proof_status,
          independence: provenance.independence,
          source_url: node.url || node.source_url || null,
          context: 'MODEL'
        });
      }
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return { file: sourceFile, status: 'OK', visited_nodes: visited, facts };
}

function detectColumn(columns, pattern) {
  return columns.find(column => pattern.test(column));
}

function scanDatabase(file, { maxTables = 80, maxRowsPerTable = 4000, maxFacts = 40000 } = {}) {
  const sourceFile = path.basename(file);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  const facts = [];
  const tables = [];
  try {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
    for (const { name } of names.slice(0, maxTables)) {
      tables.push(name);
      let rows;
      try {
        rows = db.prepare(`SELECT rowid AS __rowid, * FROM "${String(name).replace(/"/g, '""')}" LIMIT ?`).all(maxRowsPerTable);
      } catch {
        continue;
      }
      if (rows.length === 0) continue;
      const columns = Object.keys(rows[0]).filter(column => column !== '__rowid');
      const titleColumn = detectColumn(columns, /title|document|subject|name|file_path/i);
      const pageColumn = detectColumn(columns, /page/i);
      const dateColumn = detectColumn(columns, /captured_at|retrieved_at|created_at|date/i);
      for (const row of rows) {
        if (facts.length >= maxFacts) break;
        const documentTitle = titleColumn ? String(row[titleColumn] ?? '').slice(0, 300) : null;
        const page = pageColumn ? row[pageColumn] : null;
        const evidenceDate = dateColumn ? row[dateColumn] : null;
        for (const column of columns) {
          if (facts.length >= maxFacts) break;
          const value = row[column];
          if (typeof value !== 'string' || value.length < 11 || value.length > 20000) continue;
          for (const fact of extractFactsFromText({
            text: value.slice(0, 20000),
            documentTitle,
            page,
            section: name,
            sourceType: 'ARCHIVE_DATABASE',
            sourceFile,
            evidenceDate
          })) {
            // The part number is the number nearest to the found token; the
            // context scan in `scanDatabase` links the current 11-digit value.
            const extracted = String(fact.value).replace(/\D/g, '');
            const part = new RegExp(`${extracted.slice(0, 4)}\\D?${extracted.slice(4, 7)}\\D?${extracted.slice(7)}`).test(String(row[column]));
            if (fact.fact_type === FACT_TYPE.OEM_PART_NUMBER) {
              fact.part_number = extracted;
              if (!part) continue;
            } else {
              const candidates = String(row[column]).match(/(?<!\d)\d{4}[\s.\-]?\d{3}[\s.\-]?\d{4}(?!\d)/g) || [];
              const first = candidates.length === 1 ? candidates[0].replace(/\D/g, '') : null;
              fact.part_number = first;
            }
            if (!/^\d{11}$/.test(String(fact.part_number || ''))) continue;
            facts.push(fact);
          }
        }
      }
    }
  } finally {
    db.close();
  }
  return { file: sourceFile, status: 'OK', tables: tables.length, facts };
}

function dedupeFacts(facts) {
  const seen = new Map();
  for (const fact of facts) {
    const key = [fact.part_number, fact.fact_type, fact.value, fact.source_file, fact.document_page ?? ''].join('|');
    if (!seen.has(key)) seen.set(key, fact);
  }
  return [...seen.values()];
}

function writeReport({ bankRoot, manifest, extraction }) {
  const lines = [];
  lines.push('# STIHL Knowledge Bank');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push(`- Bank root: \`${bankRoot}\``);
  lines.push(`- Source root: \`${manifest?.source_root || 'unknown'}\``);
  lines.push(`- Requested archives found: ${manifest?.found ?? 0}/${manifest?.required_total ?? REQUESTED_KNOWLEDGE_FILES.length}`);
  lines.push(`- Recovery report present: ${manifest?.recovery_report_present ? 'yes' : 'no'}`);
  lines.push(`- Originals modified: ${manifest?.originals_modified ? 'yes' : 'no'}`);
  lines.push('');
  if (manifest?.files?.length) {
    lines.push('| File | Folder | Bytes | SHA-256 (first 12) | Extraction |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const file of manifest.files) {
      lines.push(`| ${file.name} | ${file.category} | ${file.size_bytes} | ${String(file.sha256).slice(0, 12)} | ${file.extraction} |`);
    }
    lines.push('');
  }
  const missing = REQUESTED_KNOWLEDGE_FILES.filter(name => !manifest?.files?.some(file => file.name === name));
  if (missing.length > 0) {
    lines.push(`## Not found in the source root (${missing.length})`);
    lines.push('');
    for (const name of missing) lines.push(`- ${name}`);
    lines.push('');
  }
  if (extraction) {
    lines.push('## Extraction');
    lines.push('');
    lines.push(`- Facts written: ${extraction.facts}`);
    lines.push(`- Documentary facts: ${extraction.documentary}`);
    lines.push(`- Unverified source facts: ${extraction.unverified}`);
    lines.push(`- Invalid records: ${extraction.invalid}`);
    lines.push(`- Part numbers covered: ${extraction.parts}`);
    lines.push('');
  }
  const target = path.join(bankRoot, BANK_LAYOUT.reports, 'KNOWLEDGE_BANK_REPORT.md');
  fs.writeFileSync(target, `${lines.join('\n')}\n`);
  return target;
}

function resolveRoot() {
  const explicit = flag('root');
  if (explicit) return explicit;
  const access = resolveKnowledgeBank();
  return access.path;
}

function main() {
  if (command === 'plan' || command === 'build') {
    const sourceRoot = flag('source') || process.env.STIHL_ARCHIVE_SOURCE || WINDOWS_AGENT_ROOT;
    if (!fs.existsSync(sourceRoot)) {
      const platformNote = process.platform === 'win32'
        ? 'The source folder does not exist on this machine.'
        : 'This runtime cannot see the Windows filesystem; the archives are not missing, the location is unreachable.';
      fail(`ACCESS_UNAVAILABLE: ${sourceRoot}. ${platformNote} Set ${KNOWLEDGE_BANK_ENV} to a readable copy.`);
    }
    const bankRoot = flag('dest') || path.join(sourceRoot, 'stihl-knowledge-bank');
    const { manifest, report } = buildManifest({ sourceRoot, bankRoot, dryRun: command === 'plan' });
    if (command === 'build') {
      fs.writeFileSync(path.join(bankRoot, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
      writeReport({ bankRoot, manifest });
    }
    const summary = {
      command,
      source_root: sourceRoot,
      bank_root: bankRoot,
      found: report.filter(entry => entry.found).length,
      requested_total: REQUESTED_KNOWLEDGE_FILES.length,
      missing: report.filter(entry => !entry.found).map(entry => entry.file),
      duplicates: manifest.duplicates,
      manifest_written: command === 'build'
    };
    if (json) console.log(JSON.stringify(summary, null, 2));
    else {
      console.log(`${command === 'build' ? 'Built' : 'Planned'} knowledge bank: ${summary.found}/${summary.requested_total} requested files`);
      for (const entry of manifest.files) console.log(`  ${entry.copy_status.padEnd(24)} ${entry.relative_path}`);
      if (summary.missing.length) console.log(`  not in source root: ${summary.missing.join(', ')}`);
      if (manifest.duplicates.length) console.log(`  duplicate names: ${manifest.duplicates.map(d => `${d.file} x${d.copies}`).join(', ')}`);
      if (command === 'build') console.log(`  manifest: ${path.join(bankRoot, MANIFEST_FILE)}`);
    }
    return;
  }

  if (command === 'verify' || command === 'extract' || command === 'report') {
    const bankRoot = resolveRoot();
    const manifestPath = path.join(bankRoot, MANIFEST_FILE);
    if (!fs.existsSync(manifestPath)) {
      fail(`NOT_BUILT: no manifest at ${manifestPath}. Run: node scripts/stihl_knowledge_bank.mjs build --source "<archives folder>"`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (command === 'verify') {
      const rows = manifest.files.map(entry => {
        const absolute = path.join(bankRoot, entry.relative_path);
        if (!fs.existsSync(absolute)) return { ...entry, integrity: 'ABSENT' };
        const observed = sha256(absolute);
        return { ...entry, observed_sha256: observed, integrity: observed === entry.sha256 ? 'MATCH' : 'DRIFT' };
      });
      const summary = {
        command,
        bank_root: bankRoot,
        checked: rows.length,
        match: rows.filter(row => row.integrity === 'MATCH').length,
        drift: rows.filter(row => row.integrity === 'DRIFT').map(row => row.name),
        absent: rows.filter(row => row.integrity === 'ABSENT').map(row => row.name),
        files: rows.map(row => ({ name: row.name, integrity: row.integrity }))
      };
      if (json) console.log(JSON.stringify(summary, null, 2));
      else console.log(`Verified ${summary.match}/${summary.checked} files; drift: ${summary.drift.length}; absent: ${summary.absent.length}`);
      if (summary.drift.length || summary.absent.length) process.exit(1);
      return;
    }

    if (command === 'report') {
      const target = writeReport({ bankRoot, manifest });
      console.log(`Report written: ${target}`);
      return;
    }

    // extract
    const facts = [];
    const sources = [];
    for (const entry of manifest.files) {
      const absolute = path.join(bankRoot, entry.relative_path);
      if (!fs.existsSync(absolute)) {
        sources.push({ file: entry.name, status: 'ABSENT' });
        continue;
      }
      if (entry.name.toLowerCase().endsWith('.json')) {
        const result = scanKnowledgeGraph(absolute);
        sources.push({ file: entry.name, status: result.status, facts: result.facts.length, visited_nodes: result.visited_nodes });
        facts.push(...result.facts);
      } else if (entry.name.toLowerCase().endsWith('.db')) {
        try {
          const result = scanDatabase(absolute);
          sources.push({ file: entry.name, status: result.status, facts: result.facts.length, tables: result.tables });
          facts.push(...result.facts);
        } catch (error) {
          sources.push({ file: entry.name, status: 'DB_UNREADABLE', error: String(error.message) });
        }
      } else if (entry.name.toLowerCase().endsWith('.zip')) {
        const inventory = readZipInventory(absolute);
        sources.push({ file: entry.name, status: inventory.status, entries: inventory.entries_read ?? null, extraction: 'ARCHIVE_INVENTORY_ONLY', inventory });
      } else {
        sources.push({ file: entry.name, status: 'NOT_EXTRACTED', reason: 'REPORT_ONLY' });
      }
    }
    const unique = dedupeFacts(facts);
    const valid = [];
    const invalid = [];
    unique.forEach((fact, index) => {
      const checked = validateEvidenceRecord(fact, { index });
      if (checked.ok) valid.push(checked.record);
      else invalid.push({ line: index + 1, errors: checked.errors, fact_type: fact.fact_type, part_number: fact.part_number });
    });
    const outDir = path.join(bankRoot, BANK_LAYOUT.extracted_evidence);
    fs.mkdirSync(outDir, { recursive: true });
    const evidencePath = path.join(bankRoot, EVIDENCE_FILE);
    fs.writeFileSync(evidencePath, valid.map(record => JSON.stringify(record)).join('\n') + (valid.length ? '\n' : ''));
    const extraction = {
      schema_version: EVIDENCE_SCHEMA,
      generated_at: new Date().toISOString(),
      bank_root: bankRoot,
      sources,
      facts: valid.length,
      invalid: invalid.length,
      documentary: valid.filter(record => record.proof_status === PROOF_STATUS.DOCUMENTARY).length,
      unverified: valid.filter(record => record.proof_status === PROOF_STATUS.UNVERIFIED).length,
      parts: new Set(valid.map(record => record.part_number)).size,
      gtins: valid.filter(record => record.fact_type === FACT_TYPE.GTIN).length,
      models: valid.filter(record => record.fact_type === FACT_TYPE.MODEL_COMPATIBILITY).length,
      archives_not_unpacked: sources.filter(source => source.extraction === 'ARCHIVE_INVENTORY_ONLY').length,
      invalid_samples: invalid.slice(0, 20)
    };
    fs.writeFileSync(path.join(outDir, 'extraction_report.json'), `${JSON.stringify(extraction, null, 2)}\n`);
    writeReport({ bankRoot, manifest, extraction });
    if (json) console.log(JSON.stringify(extraction, null, 2));
    else {
      console.log(`Extracted ${extraction.facts} facts for ${extraction.parts} part numbers (${extraction.documentary} documentary, ${extraction.unverified} unverified).`);
      console.log(`Evidence: ${evidencePath}`);
    }
    return;
  }

  fail(`Unknown command "${command}". Use plan, build, verify, extract or report.`);
}

if (isWindowsStylePath(process.cwd()) && !fs.existsSync(process.cwd())) {
  fail('ACCESS_UNAVAILABLE: the working directory is not readable in this runtime.');
}

main();
