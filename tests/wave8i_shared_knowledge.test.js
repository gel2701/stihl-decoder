import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  KNOWLEDGE_BANK_ENV,
  WINDOWS_AGENT_ROOT,
  WINDOWS_BANK_ROOT,
  describeKnowledgeBankStatus,
  resolveKnowledgeBank
} from '../src/knowledge/KnowledgeBankPath.js';
import {
  EVIDENCE_SCHEMA,
  MANIFEST_SCHEMA,
  PROOF_STATUS,
  buildKnowledgeEvidenceIndex,
  loadDerivedEvidence,
  loadKnowledgeBankManifest,
  lookupKnowledgeEvidence,
  sha256File
} from '../src/knowledge/SharedKnowledgeBank.js';
import { buildProductIdentityIndex, lookupIdentity } from '../src/affiliate/ProductIdentityIndex.js';
import { buildModelNameResolver } from '../src/affiliate/StihlModelNameResolver.js';
import {
  ADMISSION_BLOCKER,
  CLAIM_TYPE,
  buildProductionSnapshot,
  classifyProductionClaim,
  summarizeProductionClaims
} from '../src/affiliate/ProductionAdmission.js';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-kb-'));

const gtin13 = value => {
  const digits = String(value).slice(0, 12).split('').map(Number);
  const sum = digits.reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0);
  return `${String(value).slice(0, 12)}${(10 - (sum % 10)) % 10}`;
};

test('a Windows knowledge bank path on a Linux runtime is an access problem, not a missing file', () => {
  const report = resolveKnowledgeBank({
    env: { [KNOWLEDGE_BANK_ENV]: WINDOWS_BANK_ROOT },
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: { statSync: () => { const error = new Error('missing'); error.code = 'ENOENT'; throw error; }, readdirSync: () => [] }
  });
  assert.equal(report.status, 'ACCESS_UNAVAILABLE');
  assert.equal(report.reason, 'WINDOWS_PATH_NOT_MOUNTED');
  assert.equal(report.required_location, WINDOWS_BANK_ROOT);
  assert.match(report.message, /not missing/i);
  assert.match(describeKnowledgeBankStatus(report), /ACCESS_UNAVAILABLE/);
});

test('a Windows path is usable through a WSL-style mount', () => {
  const seen = [];
  const report = resolveKnowledgeBank({
    env: { [KNOWLEDGE_BANK_ENV]: WINDOWS_BANK_ROOT },
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: {
      statSync: directory => {
        seen.push(directory);
        assert.equal(directory, '/mnt/c/Users/GelliusSnippe/.agents/stihl-knowledge-bank');
        return { isDirectory: () => true };
      },
      readdirSync: () => []
    }
  });
  assert.equal(report.status, 'READY');
  assert.equal(report.path, '/mnt/c/Users/GelliusSnippe/.agents/stihl-knowledge-bank');
  assert.deepEqual(seen.length, 1);
});

test('an unreadable bank directory is reported as a permission problem', () => {
  const report = resolveKnowledgeBank({
    env: { [KNOWLEDGE_BANK_ENV]: '/srv/knowledge-bank' },
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: { statSync: () => { const error = new Error('denied'); error.code = 'EACCES'; throw error; }, readdirSync: () => [] }
  });
  assert.equal(report.status, 'ACCESS_UNAVAILABLE');
  assert.equal(report.reason, 'PERMISSION_DENIED');
});

test('a native path that does not exist is NOT_BUILT and names the build command', () => {
  const report = resolveKnowledgeBank({
    env: { [KNOWLEDGE_BANK_ENV]: '/tmp/does-not-exist-stihl-bank' },
    platform: 'linux',
    hasWindowsFilesystem: false,
    fsImpl: { statSync: () => { const error = new Error('missing'); error.code = 'ENOENT'; throw error; }, readdirSync: () => [] }
  });
  assert.equal(report.status, 'NOT_BUILT');
  assert.match(report.remediation.join(' '), /stihl_knowledge_bank\.mjs build/);
});

test('the manifest verifies hashes and reports drift without hiding it', () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'databases'));
  const file = path.join(root, 'databases', 'stihl_local_library.db');
  fs.writeFileSync(file, 'original-bytes');
  const sha256 = sha256File(file);
  const manifest = {
    schema_version: MANIFEST_SCHEMA,
    generated_at: new Date().toISOString(),
    source_root: WINDOWS_AGENT_ROOT,
    bank_root: root,
    originals_modified: false,
    files: [{ name: 'stihl_local_library.db', category: 'databases', relative_path: 'databases/stihl_local_library.db', sha256, size_bytes: 14, extraction: 'PENDING' }]
  };
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest));
  const ok = loadKnowledgeBankManifest(root);
  assert.equal(ok.ok, true);
  assert.equal(ok.verify.match, 1);
  assert.equal(ok.files[0].integrity, 'MATCH');

  fs.writeFileSync(file, 'tampered-bytes');
  const drift = loadKnowledgeBankManifest(root);
  assert.equal(drift.files[0].integrity, 'DRIFT');
  assert.equal(drift.verify.drift, 1);
});

test('a bank without a manifest is NOT_BUILT, never a list of missing archives', () => {
  const root = tempDir();
  const result = loadKnowledgeBankManifest(root);
  assert.equal(result.ok, false);
  assert.equal(result.status, 'MANIFEST_NOT_FOUND');
  assert.equal(result.files, undefined);
});

test('evidence validation rejects a bad GTIN and a fact without a date', () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'extracted-evidence'), { recursive: true });
  const records = [
    {
      part_number: '11439890600',
      fact_type: 'GTIN',
      value: '1234567890123',
      source_file: 'stihl_parts_knowledge_graph.json',
      source_type: 'KNOWLEDGE_GRAPH',
      original_evidence_date: '2025-01-04',
      proof_status: PROOF_STATUS.DOCUMENTARY,
      independence: 'INDEPENDENT'
    },
    {
      part_number: '11439890600',
      fact_type: 'MODEL_COMPATIBILITY',
      value: 'MS 241',
      source_file: 'stihl_parts_knowledge_graph.json',
      source_type: 'KNOWLEDGE_GRAPH',
      proof_status: PROOF_STATUS.UNVERIFIED,
      independence: 'INDEPENDENT'
    }
  ];
  fs.writeFileSync(
    path.join(root, 'extracted-evidence', 'part_evidence.jsonl'),
    records.map(record => JSON.stringify(record)).join('\n')
  );
  const loaded = loadDerivedEvidence(root);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.records.length, 0);
  assert.equal(loaded.invalid.length, 2);
  assert.ok(loaded.invalid[0].errors.includes('GTIN_CHECK_DIGIT_FAILED'));
  assert.ok(loaded.invalid[1].errors.includes('EVIDENCE_DATE_MISSING'));
});

test('only documentary independent facts are usable; marketplace facts never corroborate', () => {
  const gtin = gtin13('401420312345');
  const index = buildKnowledgeEvidenceIndex([
    {
      part_number: '11439890600',
      fact_type: 'GTIN',
      value: gtin,
      source_file: 'stihl_parts_knowledge_graph.json',
      source_type: 'KNOWLEDGE_GRAPH',
      original_evidence_date: '2025-01-04',
      proof_status: PROOF_STATUS.DOCUMENTARY,
      independence: 'INDEPENDENT'
    },
    {
      part_number: '11439890600',
      fact_type: 'GTIN',
      value: gtin13('401420399999'),
      source_file: 'ebay_listing_snapshot.json',
      source_type: 'MARKETPLACE_LISTING',
      original_evidence_date: '2025-01-04',
      proof_status: PROOF_STATUS.UNVERIFIED,
      independence: 'MARKETPLACE_DERIVED'
    },
    {
      part_number: '11439890600',
      fact_type: 'MODEL_COMPATIBILITY',
      value: 'MS 241',
      source_file: 'stihl_parts_knowledge_graph.json',
      source_type: 'KNOWLEDGE_GRAPH',
      original_evidence_date: '2025-01-04',
      proof_status: PROOF_STATUS.DOCUMENTARY,
      independence: 'INDEPENDENT'
    }
  ]);
  const entry = lookupKnowledgeEvidence(index, '11439890600');
  assert.deepEqual(entry.gtins.map(item => item.value), [gtin]);
  assert.deepEqual(entry.models, ['MS 241']);
  assert.equal(entry.usable, true);
  assert.equal(index.stats.marketplace_derived, 1);
  assert.equal(index.stats.gtins, 1);
});

test('the identity index accepts knowledge bank proof but never invents a GTIN', () => {
  const gtin = gtin13('401420322222');
  const knowledgeBankEvidence = buildKnowledgeEvidenceIndex([
    {
      part_number: '11439890600',
      fact_type: 'GTIN',
      value: gtin,
      source_file: 'stihl_local_library.db',
      source_type: 'ARCHIVE_DATABASE',
      original_evidence_date: '2024-06-01',
      proof_status: PROOF_STATUS.DOCUMENTARY,
      independence: 'INDEPENDENT'
    },
    {
      part_number: '11439890600',
      fact_type: 'ALTERNATIVE_PART_NUMBER',
      value: '11439890601',
      source_file: 'stihl_local_library.db',
      source_type: 'ARCHIVE_DATABASE',
      original_evidence_date: '2024-06-01',
      proof_status: PROOF_STATUS.DOCUMENTARY,
      independence: 'INDEPENDENT'
    }
  ]);
  const { parts, stats } = buildProductIdentityIndex({ knowledgeBankEvidence });
  const facts = lookupIdentity({ parts }, '11439890600');
  // The identity index normalises a GTIN-13 to its canonical GTIN-14 form.
  assert.deepEqual(facts.gtins, [gtin.padStart(14, '0')]);
  assert.deepEqual(facts.replacements.map(row => row.number), ['11439890601']);
  assert.equal(stats.with_knowledge_bank, 1);

  const empty = buildProductIdentityIndex({ knowledgeBankEvidence: buildKnowledgeEvidenceIndex([]) });
  assert.equal(lookupIdentity(empty, '11439890600').gtins.length, 0);
});

test('production admission refuses a first-purchase claim without a live snapshot', () => {
  const claim = classifyProductionClaim({
    partNumber: '11439890600',
    marketplace: 'EBAY_NL',
    production: { available: false, parts: new Map() }
  });
  assert.equal(claim.admissible, false);
  assert.equal(claim.blocker, ADMISSION_BLOCKER.PRODUCTION_DATA_UNAVAILABLE);
  assert.equal(claim.claim_type, null);

  const summary = summarizeProductionClaims([{ part_number: '11439890600', marketplace: 'EBAY_NL' }], null);
  assert.equal(summary.first_direct_link, 0);
  assert.equal(summary.inadmissible, 1);
});

test('production admission separates direct, eBay, NL and DE first links', () => {
  const production = buildProductionSnapshot({
    unique_parts_count: 1,
    generate: null,
    buyable_part_numbers: ['41481822800'],
    marketplace_by_part: { '41481822800': ['ebay.nl'] }
  });
  assert.equal(production.available, true);

  const newPart = classifyProductionClaim({ partNumber: '11439890600', marketplace: 'EBAY_DE', production });
  assert.equal(newPart.claim_type, CLAIM_TYPE.FIRST_DIRECT_LINK);
  assert.ok(newPart.firsts.includes(CLAIM_TYPE.FIRST_EBAY_LINK));
  assert.ok(newPart.firsts.includes(CLAIM_TYPE.FIRST_DE_OPPORTUNITY));

  const knownNl = classifyProductionClaim({ partNumber: '41481822800', marketplace: 'EBAY_DE', production });
  assert.equal(knownNl.claim_type, CLAIM_TYPE.FIRST_DE_OPPORTUNITY);
  assert.equal(knownNl.firsts.includes(CLAIM_TYPE.FIRST_EBAY_LINK), false);
  assert.equal(knownNl.firsts.includes(CLAIM_TYPE.FIRST_NL_OPPORTUNITY), false);

  const sameMarket = classifyProductionClaim({ partNumber: '41481822800', marketplace: 'EBAY_NL', production });
  assert.equal(sameMarket.claim_type, CLAIM_TYPE.ADDITIONAL_OFFER);
  assert.equal(sameMarket.blocker, ADMISSION_BLOCKER.MARKETPLACE_ALREADY_COVERED);

  const invalid = classifyProductionClaim({ partNumber: 'abc', marketplace: 'EBAY_NL', production });
  assert.equal(invalid.blocker, ADMISSION_BLOCKER.PART_NUMBER_INVALID);
});

test('duplicate offers in one batch count as one first link per part and claim', () => {
  const production = buildProductionSnapshot({ buyable_part_numbers: [], marketplace_by_part: {} });
  const summary = summarizeProductionClaims([
    { part_number: '11439890600', marketplace: 'EBAY_NL' },
    { part_number: '11439890600', marketplace: 'EBAY_DE' },
    { part_number: '11439890600', marketplace: 'EBAY_NL' }
  ], production);
  assert.equal(summary.first_direct_link, 1);
  assert.equal(summary.first_ebay_link, 1);
  assert.equal(summary.first_nl_opportunity, 1);
  assert.equal(summary.first_de_opportunity, 1);
  assert.equal(summary.unique_parts, 1);
});

test('the model resolver keeps exact, variant and base relations apart', () => {
  const resolver = buildModelNameResolver(
    [
      { id: 'stihl_ms_201', model_name: 'MS 201' },
      { id: 'stihl_ms_201_tcm', model_name: 'MS 201 TCM' },
      { id: 'stihl_ms_211', model_name: 'MS 211' },
      { id: 'stihl_fs_560_c_em', model_name: 'FS 560 C-EM' }
    ],
    [{ canonical_model_id: 'ms_241_c_m', base_model_name: 'MS 241 C-M' }]
  );
  assert.equal(resolver.resolve('ms_201'), 'MS 201');
  assert.equal(resolver.resolve('stihl_ms_201_tcm'), 'MS 201 TCM');
  assert.equal(resolver.resolve('ms_241_c_m'), 'MS 241 C-M');
  assert.equal(resolver.resolve('ms_241'), null, 'a missing base id is never guessed');
  assert.equal(resolver.resolve('ms_999'), null);
  assert.equal(resolver.resolve(''), null);
  // A different model is never merged into a neighbour.
  assert.notEqual(resolver.resolve('ms_201'), resolver.resolve('ms_211'));
});

test('the resolver refuses to invent a model for an unknown id', () => {
  const resolver = buildModelNameResolver([], []);
  assert.equal(resolver.resolve('ms_201'), null);
  assert.equal(resolver.stats.unresolved, 1);
});

test('an empty evidence file is valid and yields an empty index', () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, 'extracted-evidence'), { recursive: true });
  fs.writeFileSync(path.join(root, 'extracted-evidence', 'part_evidence.jsonl'), '');
  const loaded = loadDerivedEvidence(root);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.records.length, 0);
  const index = buildKnowledgeEvidenceIndex(loaded.records);
  assert.equal(index.stats.records, 0);
  assert.equal(index.parts.size, 0);
  assert.equal(EVIDENCE_SCHEMA, 'stihl-knowledge-evidence-v1');
});
