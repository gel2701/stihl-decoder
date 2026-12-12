#!/usr/bin/env node
/**
 * scripts/stihl_knowledge_bank.mjs
 *
 * Wave 8I / 8J — build, verify, extract and export-cloud for the shared STIHL
 * knowledge bank.
 *
 * Run on the workstation holding the 15 archives. Original files are read-only;
 * every copy, hash, derived fact file and report lives under
 * `<source>/stihl-knowledge-bank` (never inside the public repository).
 *
 * Commands
 *   plan          show what will be copied, without writing (default)
 *   build         create folders, copy the 15 archives + recovery report, hash
 *                 them and write manifest.json
 *   verify        re-hash every source & derived file and report drift/absence
 *   extract       fully extract all knowledge graphs, SQLite DBs, and ZIP
 *                 archives (MD/CSV/JSON/HTML + STIHL PDFs) with strict
 *                 provenance checks and zero silent node/row/length truncation
 *   report        write Markdown summary of manifest + extraction
 *   export-cloud  write a sanitized, portable cloud evidence bundle (zero raw
 *                 archives, zero personal filesystem paths, SHA-256 verified)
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
  EXTRACTION_REPORT_FILE,
  FACT_TYPE,
  IMPORT_VERSION,
  MANIFEST_SCHEMA,
  MODEL_FACTS_FILE,
  PROOF_STATUS,
  containsSensitivePathOrSecret,
  loadKnowledgeBankManifest,
  sanitizeManifestForCloud,
  validateEvidenceRecord
} from '../src/knowledge/SharedKnowledgeBank.js';
import {
  scanDatabase,
  scanKnowledgeGraph,
  scanZipArchive
} from '../src/knowledge/ArchiveExtractor.js';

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
      extraction: 'PENDING',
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
    import_version: IMPORT_VERSION,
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

function dedupeFacts(facts) {
  const seen = new Map();
  for (const fact of facts) {
    const key = [
      fact.part_number,
      fact.fact_type,
      fact.value,
      fact.source_file,
      fact.proof_status || '',
      fact.document_page ?? ''
    ].join('|');
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, fact);
    } else if (existing.proof_status !== PROOF_STATUS.DOCUMENTARY && fact.proof_status === PROOF_STATUS.DOCUMENTARY) {
      seen.set(key, fact);
    }
  }
  return [...seen.values()];
}

function dedupeModelFacts(modelFacts) {
  const seen = new Map();
  for (const fact of modelFacts) {
    const key = [
      fact.model_id,
      fact.fact_type,
      fact.field_key,
      String(fact.value),
      fact.source_file,
      fact.proof_status || ''
    ].join('|');
    if (!seen.has(key)) seen.set(key, fact);
  }
  return [...seen.values()];
}

function writeReport({ bankRoot, manifest, extraction }) {
  const lines = [];
  lines.push('# STIHL Knowledge Bank');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Import version: \`${manifest?.import_version || IMPORT_VERSION}\``);
  lines.push('');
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
    lines.push(`- Part facts written: ${extraction.facts}`);
    lines.push(`- Model technical & repair facts written: ${extraction.model_facts_total ?? 0}`);
    lines.push(`- Documentary part facts: ${extraction.documentary}`);
    lines.push(`- Unverified source part facts: ${extraction.unverified}`);
    lines.push(`- Invalid records: ${extraction.invalid}`);
    lines.push(`- Part numbers covered: ${extraction.parts}`);
    lines.push(`- Independent documentary GTINs: ${extraction.documentary_gtins ?? 0} (total GTINs: ${extraction.gtins})`);
    lines.push(`- Alternative/supersession facts: ${extraction.alternatives ?? 0}`);
    lines.push(`- Service kit facts: ${extraction.service_kits ?? 0}`);
    lines.push(`- ZIP archives unpacked in-memory (not inventory-only): ${extraction.archives_processed ?? 0} (inventory-only remaining: ${extraction.archives_not_unpacked})`);
    lines.push('');
  }
  const target = path.join(bankRoot, BANK_LAYOUT.reports, 'KNOWLEDGE_BANK_REPORT.md');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${lines.join('\n')}\n`);
  return target;
}

function buildDerivedArtifactList(bankRoot, relPaths) {
  const list = [];
  for (const rel of relPaths) {
    const normalizedRel = rel.split(path.sep).join('/');
    const abs = path.join(bankRoot, normalizedRel);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    const lineCount = normalizedRel.endsWith('.jsonl')
      ? raw.split('\n').filter(l => l.trim().length > 0).length
      : null;
    list.push({
      relative_path: normalizedRel,
      size_bytes: fs.statSync(abs).size,
      sha256: sha256(abs),
      ...(lineCount !== null ? { record_count: lineCount } : {})
    });
  }
  return list;
}

function resolveRoot() {
  const explicit = flag('root');
  if (explicit) return explicit;
  const access = resolveKnowledgeBank();
  return access.path;
}

async function runExtract(bankRoot, manifest, manifestPath) {
  const facts = [];
  const modelFacts = [];
  const sources = [];
  const seenJsonSha256 = new Set();
  const seenPdfSha256 = new Set();
  const pdfCacheDir = path.join(bankRoot, BANK_LAYOUT.extracted_evidence, '.pdf_cache');
  const limitsAndSkips = [];

  // Process Knowledge Graphs first (records SHA-256 so identical copies inside semantic ZIPs aren't double-counted),
  // then v2 PDF ZIP before v1 PDF ZIP so identical PDFs aren't parsed twice, then all remaining archives & DBs.
  const orderedFiles = [...manifest.files].sort((a, b) => {
    const priority = f => {
      if (f.name.endsWith('.json')) return 0;
      if (f.name === 'stihl_archive_official_documentation_v2.zip') return 1;
      if (f.name === 'stihl_archive_official_documentation.zip') return 2;
      if (f.name.endsWith('.zip')) return 3;
      if (f.name.endsWith('.db')) return 4;
      return 5;
    };
    return priority(a) - priority(b);
  });

  const extractionStatusByName = new Map();

  for (const entry of orderedFiles) {
    const absolute = path.join(bankRoot, entry.relative_path);
    if (!fs.existsSync(absolute)) {
      sources.push({ file: entry.name, status: 'ABSENT' });
      extractionStatusByName.set(entry.name, 'ABSENT');
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.json')) {
      seenJsonSha256.add(sha256(absolute));
      const result = scanKnowledgeGraph(absolute, { maxRecords: Infinity });
      sources.push({
        file: entry.name,
        status: result.status,
        facts: result.facts.length,
        model_facts: result.model_facts.length,
        visited_nodes: result.visited_nodes,
        truncated: result.truncated
      });
      facts.push(...result.facts);
      modelFacts.push(...result.model_facts);
      extractionStatusByName.set(entry.name, result.status === 'OK' ? 'KG_FULL_EXTRACTED' : result.status);
    } else if (lower.endsWith('.db')) {
      try {
        const result = scanDatabase(absolute, { Database, maxRowsPerTable: Infinity });
        sources.push({
          file: entry.name,
          status: result.status,
          facts: result.facts.length,
          model_facts: result.model_facts.length,
          tables: result.tables,
          rows_processed: result.rows_processed,
          truncated: result.truncated
        });
        facts.push(...result.facts);
        modelFacts.push(...result.model_facts);
        extractionStatusByName.set(entry.name, result.status === 'OK' ? 'DB_FULL_EXTRACTED' : result.status);
      } catch (error) {
        sources.push({ file: entry.name, status: 'DB_UNREADABLE', error: String(error.message) });
        extractionStatusByName.set(entry.name, 'DB_UNREADABLE');
      }
    } else if (lower.endsWith('.zip')) {
      const perPdfTimeoutMs = Number(flag('pdf-timeout-ms') || '12000');
      const result = await scanZipArchive(absolute, {
        seenJsonSha256,
        seenPdfSha256,
        pdfCacheDir,
        perPdfTimeoutMs
      });
      sources.push({
        file: entry.name,
        status: result.status,
        extraction: result.extraction,
        entries_total: result.entries_total,
        entries_processed: result.entries_processed,
        pdfs_parsed: result.pdfs_parsed,
        facts: result.facts.length,
        model_facts: result.model_facts.length,
        limits_or_skips_count: result.limits_or_skips.length
      });
      for (const ls of result.limits_or_skips) {
        limitsAndSkips.push({ archive: entry.name, ...ls });
      }
      facts.push(...result.facts);
      modelFacts.push(...result.model_facts);
      extractionStatusByName.set(entry.name, result.extraction);
    } else {
      sources.push({ file: entry.name, status: 'REPORT_ONLY', extraction: 'REPORT_ONLY' });
      extractionStatusByName.set(entry.name, 'REPORT_ONLY');
    }
  }

  for (const entry of manifest.files) {
    if (extractionStatusByName.has(entry.name)) {
      entry.extraction = extractionStatusByName.get(entry.name);
    }
  }
  manifest.import_version = IMPORT_VERSION;

  const unique = dedupeFacts(facts);
  const valid = [];
  const invalid = [];
  unique.forEach((fact, index) => {
    const checked = validateEvidenceRecord(fact, { index });
    if (checked.ok) valid.push(checked.record);
    else invalid.push({ line: index + 1, errors: checked.errors, fact_type: fact.fact_type, part_number: fact.part_number });
  });

  const uniqueModelFacts = dedupeModelFacts(modelFacts);

  const outDir = path.join(bankRoot, BANK_LAYOUT.extracted_evidence);
  fs.mkdirSync(outDir, { recursive: true });
  const evidencePath = path.join(bankRoot, EVIDENCE_FILE);
  const modelFactsPath = path.join(bankRoot, MODEL_FACTS_FILE);
  fs.writeFileSync(evidencePath, valid.map(record => JSON.stringify(record)).join('\n') + (valid.length ? '\n' : ''));
  fs.writeFileSync(modelFactsPath, uniqueModelFacts.map(record => JSON.stringify(record)).join('\n') + (uniqueModelFacts.length ? '\n' : ''));

  const extraction = {
    schema_version: EVIDENCE_SCHEMA,
    import_version: IMPORT_VERSION,
    generated_at: new Date().toISOString(),
    limits_applied: {
      kg_max_nodes: 'UNLIMITED',
      sqlite_max_rows_per_table: 'UNLIMITED',
      text_max_length: 'CHUNKED_UNLIMITED',
      pdf_per_file_timeout_ms: Number(flag('pdf-timeout-ms') || '12000')
    },
    sources,
    facts: valid.length,
    invalid: invalid.length,
    documentary: valid.filter(record => record.proof_status === PROOF_STATUS.DOCUMENTARY).length,
    unverified: valid.filter(record => record.proof_status === PROOF_STATUS.UNVERIFIED).length,
    parts: new Set(valid.map(record => record.part_number)).size,
    documentary_parts: new Set(valid.filter(r => r.proof_status === PROOF_STATUS.DOCUMENTARY && r.independence === 'INDEPENDENT').map(r => r.part_number)).size,
    gtins: valid.filter(record => record.fact_type === FACT_TYPE.GTIN).length,
    documentary_gtins: valid.filter(record => record.fact_type === FACT_TYPE.GTIN && record.proof_status === PROOF_STATUS.DOCUMENTARY).length,
    alternatives: valid.filter(record => record.fact_type === FACT_TYPE.ALTERNATIVE_PART_NUMBER).length,
    models: valid.filter(record => record.fact_type === FACT_TYPE.MODEL_COMPATIBILITY).length,
    documentary_models: valid.filter(record => record.fact_type === FACT_TYPE.MODEL_COMPATIBILITY && record.proof_status === PROOF_STATUS.DOCUMENTARY).length,
    service_kits: valid.filter(record => record.fact_type === FACT_TYPE.MAINTENANCE_KIT).length,
    model_facts_total: uniqueModelFacts.length,
    model_facts_models: new Set(uniqueModelFacts.map(m => m.model_id)).size,
    model_facts_documentary: uniqueModelFacts.filter(m => m.proof_status === PROOF_STATUS.DOCUMENTARY).length,
    archives_processed: sources.filter(s => String(s.extraction || '').startsWith('ZIP_FULL')).length,
    archives_not_unpacked: sources.filter(s => s.extraction === 'ARCHIVE_INVENTORY_ONLY').length,
    limits_or_skips: limitsAndSkips.slice(0, 100),
    limits_or_skips_total: limitsAndSkips.length,
    invalid_samples: invalid.slice(0, 20)
  };

  fs.writeFileSync(path.join(bankRoot, EXTRACTION_REPORT_FILE), `${JSON.stringify(extraction, null, 2)}\n`);
  writeReport({ bankRoot, manifest, extraction });

  manifest.derived_artifacts = buildDerivedArtifactList(bankRoot, [
    EVIDENCE_FILE,
    MODEL_FACTS_FILE,
    EXTRACTION_REPORT_FILE,
    path.join(BANK_LAYOUT.reports, 'KNOWLEDGE_BANK_REPORT.md')
  ]);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (json) console.log(JSON.stringify(extraction, null, 2));
  else {
    console.log(`Extracted ${extraction.facts} part facts (${extraction.parts} parts: ${extraction.documentary} documentary, ${extraction.unverified} unverified) and ${extraction.model_facts_total} model technical/repair facts (${extraction.model_facts_models} models).`);
    console.log(`Archives unpacked: ${extraction.archives_processed} | Inventory-only: ${extraction.archives_not_unpacked} | Skips/limits logged: ${extraction.limits_or_skips_total}`);
    console.log(`Evidence: ${evidencePath}`);
  }
}

function runExportCloud(bankRoot, manifest, outDir) {
  if (!outDir) fail('Missing --out <target directory> for export-cloud');
  const resolvedOut = path.resolve(outDir);
  fs.mkdirSync(path.join(resolvedOut, BANK_LAYOUT.extracted_evidence), { recursive: true });
  fs.mkdirSync(path.join(resolvedOut, BANK_LAYOUT.reports), { recursive: true });

  const filesToCopy = [
    EVIDENCE_FILE,
    MODEL_FACTS_FILE,
    EXTRACTION_REPORT_FILE,
    path.join(BANK_LAYOUT.reports, 'KNOWLEDGE_BANK_REPORT.md')
  ];

  for (const rel of filesToCopy) {
    const src = path.join(bankRoot, rel);
    const dst = path.join(resolvedOut, rel);
    if (!fs.existsSync(src)) fail(`Missing required derived file before export-cloud: ${src}`);
    const content = fs.readFileSync(src, 'utf8');
    if (containsSensitivePathOrSecret(content)) {
      fail(`CLOUD_SAFETY_BLOCKED: sensitive local path or secret detected in ${rel}`);
    }
    fs.writeFileSync(dst, content, 'utf8');
  }

  const derivedArtifacts = buildDerivedArtifactList(resolvedOut, filesToCopy);
  const sanitizedManifest = sanitizeManifestForCloud(manifest, { derivedArtifacts });
  const manifestText = `${JSON.stringify(sanitizedManifest, null, 2)}\n`;
  if (containsSensitivePathOrSecret(manifestText)) {
    fail('CLOUD_SAFETY_BLOCKED: sensitive local path or secret detected in sanitized manifest');
  }
  fs.writeFileSync(path.join(resolvedOut, MANIFEST_FILE), manifestText, 'utf8');

  const verifyCheck = loadKnowledgeBankManifest(resolvedOut);
  if (!verifyCheck.ok || verifyCheck.verify_derived.drift > 0 || verifyCheck.verify_derived.absent > 0) {
    fail(`Cloud bundle verification failed after export: ${JSON.stringify(verifyCheck.verify_derived)}`);
  }

  const summary = {
    ok: true,
    command: 'export-cloud',
    out_dir: resolvedOut,
    import_version: sanitizedManifest.import_version,
    derived_artifacts: derivedArtifacts,
    source_hashes_recorded: sanitizedManifest.files.length,
    contains_raw_archives: false,
    contains_personal_paths: false
  };
  if (json) console.log(JSON.stringify(summary, null, 2));
  else console.log(`Exported clean cloud bundle (${derivedArtifacts.length} derived files, ${sanitizedManifest.files.length} source hashes) to ${resolvedOut}`);
}

async function main() {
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

  if (command === 'verify' || command === 'extract' || command === 'report' || command === 'export-cloud') {
    const bankRoot = resolveRoot();
    const manifestPath = path.join(bankRoot, MANIFEST_FILE);
    if (!fs.existsSync(manifestPath)) {
      fail(`NOT_BUILT: no manifest at ${manifestPath}. Run: node scripts/stihl_knowledge_bank.mjs build --source "<archives folder>"`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    if (command === 'verify') {
      const checked = loadKnowledgeBankManifest(bankRoot);
      if (!checked.ok) fail(`MANIFEST_INVALID: ${checked.status}`);
      const isCloud = Boolean(manifest.portable_cloud_bundle);
      const summary = {
        command,
        bank_root: bankRoot,
        import_version: manifest.import_version || null,
        portable_cloud_bundle: isCloud,
        checked: checked.files.length,
        match: checked.verify.match,
        drift: checked.files.filter(r => r.integrity === 'DRIFT').map(r => r.name),
        absent: checked.files.filter(r => r.integrity === 'ABSENT').map(r => r.name),
        derived_checked: checked.derived_artifacts.length,
        derived_match: checked.verify_derived.match,
        derived_drift: checked.derived_artifacts.filter(r => r.integrity === 'DRIFT').map(r => r.relative_path),
        derived_absent: checked.derived_artifacts.filter(r => r.integrity === 'ABSENT').map(r => r.relative_path)
      };
      if (json) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log(`Verified ${summary.match}/${summary.checked} source files; derived: ${summary.derived_match}/${summary.derived_checked}; drift: ${summary.drift.length + summary.derived_drift.length}; absent: ${summary.absent.length + summary.derived_absent.length}`);
      }
      if (summary.drift.length || summary.absent.length || summary.derived_drift.length || summary.derived_absent.length) {
        process.exit(1);
      }
      return;
    }

    if (command === 'report') {
      const target = writeReport({ bankRoot, manifest });
      console.log(`Report written: ${target}`);
      return;
    }

    if (command === 'extract') {
      await runExtract(bankRoot, manifest, manifestPath);
      return;
    }

    if (command === 'export-cloud') {
      runExportCloud(bankRoot, manifest, flag('out'));
      return;
    }
  }

  fail(`Unknown command "${command}". Use plan, build, verify, extract, report or export-cloud.`);
}

if (isWindowsStylePath(process.cwd()) && !fs.existsSync(process.cwd())) {
  fail('ACCESS_UNAVAILABLE: the working directory is not readable in this runtime.');
}

await main();
