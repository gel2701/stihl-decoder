import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

import {
  FACT_TYPE,
  PROOF_STATUS,
  INDEPENDENCE,
  IMPORT_VERSION,
  containsSensitivePathOrSecret,
  sanitizeTextForCloud,
  sanitizeManifestForCloud,
  loadKnowledgeBankManifest
} from '../src/knowledge/SharedKnowledgeBank.js';
import {
  verifyDocumentProvenance,
  chunkTextWithOverlap,
  extractFactsFromText,
  extractModelSpecsFromText,
  detectModelFromArchiveFilename,
  scanKnowledgeGraphParsed,
  scanDatabase,
  scanZipArchive
} from '../src/knowledge/ArchiveExtractor.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

function buildSyntheticZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { name, content, deflate = false } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compBuf = deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = deflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0x524b, 12);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x524b, 14);
    cdh.writeUInt32LE(0, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compBuf);
    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Provenance check: "STIHL" in document title + page number is insufficient for DOCUMENTARY_CORROBORATION', () => {
  const scribd = verifyDocumentProvenance({
    sourceFile: 'stihl_scribd_documentation.db',
    sourceType: 'ARCHIVE_DATABASE',
    documentTitle: 'STIHL MS 261 Workshop Manual Page 42',
    itemUrl: 'https://www.scribd.com/document/12345/STIHL',
    page: 42
  });
  assert.equal(scribd.proof_status, PROOF_STATUS.UNVERIFIED);

  const forum = verifyDocumentProvenance({
    sourceFile: 'stihl_opeforum_documentation.db',
    sourceType: 'ARCHIVE_DATABASE',
    documentTitle: 'STIHL 044 rebuild specs',
    itemUrl: 'https://opeforum.com/threads/stihl-044.123/',
    page: 3
  });
  assert.equal(forum.proof_status, PROOF_STATUS.UNVERIFIED);

  const retailer = verifyDocumentProvenance({
    sourceFile: 'stihl_parts_knowledge_graph.json',
    sourceClass: 'SECONDARY',
    sourceSubtype: 'COMMERCIAL_PARTS_CATALOG',
    documentTitle: 'STIHL Air Filter 1123 120 1612',
    itemUrl: 'https://www.gardenhirespares.co.uk/stihl-11231201612',
    page: 1
  });
  assert.equal(retailer.proof_status, PROOF_STATUS.UNVERIFIED);

  const pdfWithoutVerifiedContent = verifyDocumentProvenance({
    sourceFile: 'stihl_archive_official_documentation_v2.zip',
    sourceType: 'OFFICIAL_PDF_MANUAL',
    documentTitle: 'STIHL MS 260.pdf',
    page: 5,
    verifiedOfficialContent: false
  });
  assert.equal(pdfWithoutVerifiedContent.proof_status, PROOF_STATUS.UNVERIFIED);

  const verifiedOfficialScs = verifyDocumentProvenance({
    sourceFile: 'stihl_local_library.db',
    sourceType: 'ARCHIVE_DATABASE',
    documentTitle: 'MS 261 C-M Testing and Setting Data',
    filePathRef: 'doc/TS_Data/MS261_TS.md',
    page: 2
  });
  assert.equal(verifiedOfficialScs.proof_status, PROOF_STATUS.DOCUMENTARY);
  assert.equal(verifiedOfficialScs.independence, INDEPENDENCE.INDEPENDENT);
});

test('Anti-false-linking: Wayback timestamps stripped and multi-part text does not emit bogus GTINs', () => {
  const waybackText = 'https://web.archive.org/web/20191114030707/https://www.stihlusa.com/ Part 1123 120 1612 GTIN: 20191114030707';
  const facts = extractFactsFromText({
    text: waybackText,
    sourceFile: 'stihlusa_knowledge_graph.json',
    sourceType: 'KNOWLEDGE_GRAPH',
    evidenceDate: '2019-11-14T03:07:07.000Z',
    provenance: { proof_status: PROOF_STATUS.DOCUMENTARY, independence: INDEPENDENCE.INDEPENDENT, authority: 'OFFICIAL_MANUFACTURER_WEB' }
  });
  assert.equal(facts.filter(f => f.fact_type === FACT_TYPE.GTIN).length, 0);
  assert.equal(facts[0].original_evidence_date, '2019-11-14T03:07:07.000Z');
});

test('Unlimited extraction: KG >20k nodes, SQLite >4k rows, long >20KB text chunks, and ZIP DEFLATE extraction', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8j-test-'));
  try {
    // 1. KG with 25,005 nodes (>20,000 limit in Wave 8I)
    const nodes = [];
    for (let i = 0; i < 25005; i += 1) {
      if (i === 25004) {
        nodes.push({
          source_class: 'PRIMARY',
          source_subtype: 'OFFICIAL_MANUFACTURER_WEBSITE',
          url: 'https://www.stihlusa.com/products/parts/test',
          part_number: '1123 120 1612',
          gtin: '0886661466528',
          document_title: 'STIHL USA Official Air Filter',
          snapshot_date: '2024-05-01T00:00:00Z'
        });
      } else {
        nodes.push({ id: i, tag: 'padding' });
      }
    }
    const kgRes = scanKnowledgeGraphParsed({ nodes }, { sourceFile: 'stihlusa_knowledge_graph.json' });
    assert.ok(kgRes.visited_nodes > 25000);
    assert.equal(kgRes.truncated, false);
    assert.ok(kgRes.facts.some(f => f.part_number === '11231201612' && f.fact_type === FACT_TYPE.GTIN && f.value === '0886661466528'));

    // 2. SQLite >4,000 rows AND >20KB long text field
    const dbPath = path.join(dir, 'stihl_local_library.db');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE docs (id INTEGER PRIMARY KEY, file_path TEXT, title TEXT, page INTEGER, body TEXT);');
    const ins = db.prepare('INSERT INTO docs (id, file_path, title, page, body) VALUES (?, ?, ?, ?, ?)');
    db.exec('BEGIN');
    for (let i = 1; i <= 4050; i += 1) {
      const body = i === 4050
        ? `${'x '.repeat(12000)}Part 1141 120 1600 replaces 1141 120 1601`
        : 'filler row';
      ins.run(i, i === 4050 ? 'doc/TS_Data/MS261_TS.md' : 'doc/misc.txt', 'MS 261 TS', 4, body);
    }
    db.exec('COMMIT');
    db.close();
    assert.equal(chunkTextWithOverlap('a'.repeat(35000)).length, 3);
    const dbRes = scanDatabase(dbPath, { Database: DatabaseSync, pageSize: 500 });
    assert.equal(dbRes.rows_processed, 4050);
    assert.equal(dbRes.truncated, false);
    assert.ok(dbRes.facts.some(f => f.part_number === '11411201600' && f.fact_type === FACT_TYPE.OEM_PART_NUMBER));

    // 3. ZIP DEFLATE + STORED extraction
    const zipPath = path.join(dir, 'stihl_models_documentation_archive.zip');
    const zipBuf = buildSyntheticZip([
      {
        name: 'doc/TS_Data/CHAIN_STIHL_MS261_TS_FULL.md',
        content: 'Testing and Setting Data Chain Saw: MS 261\nPiston displacement cc 50.2 3.06\nCylinder bore diameter mm in 44.7 1.76\nPiston stroke mm in 32.0 1.26',
        deflate: true
      },
      {
        name: 'parts.csv',
        content: 'part_number,gtin\n1141 080 2104,0886661466528',
        deflate: false
      }
    ]);
    fs.writeFileSync(zipPath, zipBuf);
    const zipRes = await scanZipArchive(zipPath, { pdfCacheDir: path.join(dir, 'pdf_cache') });
    assert.equal(zipRes.entries_total, 2);
    assert.equal(zipRes.entries_processed, 2);
    assert.ok(zipRes.facts.some(f => f.part_number === '11410802104'));
    assert.ok(zipRes.model_facts.some(m => m.model_id === 'ms-261' && m.field_key === 'displacement_cc' && m.value === 50.2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Combined multi-model header extraction does not misattribute specs to one model', () => {
  assert.equal(
    detectModelFromArchiveFilename('OUT_STIHL_FS120_TS_FULL.md', 'Testing and Setting Data Brushcutter: FS 120, 200, 250\nPiston displacement cc 30.8 1.88'),
    null
  );
  assert.equal(
    detectModelFromArchiveFilename('CHAIN_STIHL_MS261_TS_FULL.md', 'Testing and Setting Data Chain Saw: MS 261'),
    'MS 261'
  );

  assert.equal(containsSensitivePathOrSecret('C:\\Users\\GelliusSnippe\\secret'), true);
  assert.equal(containsSensitivePathOrSecret('file:///D:/Downloads/manual.pdf'), true);
  assert.equal(containsSensitivePathOrSecret('extracted-evidence/part_evidence.jsonl'), false);
  assert.equal(sanitizeTextForCloud('From D:\\Downloads\\manual.pdf page 4'), 'From <LOCAL_SOURCE_ARCHIVE> page 4');

  const manifest = {
    schema_version: 'stihl-knowledge-bank-manifest-v1',
    import_version: IMPORT_VERSION,
    source_root: 'C:\\Users\\GelliusSnippe\\.agents',
    bank_root: 'C:\\Users\\GelliusSnippe\\.agents\\stihl-knowledge-bank',
    requested_total: 1,
    present_count: 1,
    missing_count: 0,
    originals_modified: false,
    files: [
      {
        filename: 'test.json',
        required: true,
        present: true,
        source_path: 'C:\\Users\\GelliusSnippe\\.agents\\test.json',
        bank_path: 'C:\\Users\\GelliusSnippe\\.agents\\stihl-knowledge-bank\\sources\\test.json',
        size_bytes: 10,
        sha256: 'abc'
      }
    ]
  };
  const sanitized = sanitizeManifestForCloud(manifest, { derivedArtifacts: [] });
  assert.equal(sanitized.portable_cloud_bundle, true);
  assert.equal(containsSensitivePathOrSecret(JSON.stringify(sanitized)), false);

  const tempBank = fs.mkdtempSync(path.join(os.tmpdir(), 'wave8j-manifest-'));
  try {
    fs.writeFileSync(path.join(tempBank, 'manifest.json'), JSON.stringify(sanitized));
    const check = loadKnowledgeBankManifest(tempBank);
    assert.equal(check.status, 'OK');
    assert.equal(check.ok, true);
  } finally {
    fs.rmSync(tempBank, { recursive: true, force: true });
  }
});
