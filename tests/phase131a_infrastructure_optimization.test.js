import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadEbayCachedOffers,
  loadEbayOfferStore,
  loadEbayRuntimeRows
} from '../src/affiliate/EbayOfferStore.js';
import {
  loadGermanEvidenceSnapshot,
  mergeGermanEvidenceIntoOfferMap
} from '../src/affiliate/GermanRepositoryEvidence.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import {
  planResearchArchive,
  applyResearchArchive,
  restoreResearchArchive,
  ARCHIVE_MANIFEST_REL
} from '../scripts/phase131a_research_archive.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Phase 131A lazy eBay map matches the full store parse for every part', () => {
  const dir = tempDir('p131a-lazy-map-');
  const storePath = path.join(dir, 'ebay_offers.json');
  const make = (part, itemId, extra = {}) => ({
    part_number: part,
    related_part_numbers: [],
    item_id: itemId,
    marketplace: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: `STIHL ${part}`,
    seller_name: 'seller',
    item_price: 19.95,
    shipping_status: 'CONFIRMED',
    ships_to_nl: true,
    ships_to_de: false,
    product_evidence: { large: 'x'.repeat(500) },
    ...extra
  });
  const offers = [
    make('40028202302', 'v1|1|0'),
    make('40028202302', 'v1|2|0'),
    make('00008903400', 'v1|3|0'),
    make('00008903400', 'v1|4|0', { decision: 'REVIEW', status: 'NEEDS_EVIDENCE' }),
    make('00008903400', 'v1|5|0', { status: 'INACTIVE' })
  ];
  fs.writeFileSync(storePath, JSON.stringify({ schema_version: '1.0.0', offers }, null, 2));

  const lazy = loadEbayCachedOffers(storePath);
  const expected = new Map();
  for (const offer of loadEbayOfferStore(storePath).offers) {
    if (!offer || offer.decision !== 'ACCEPT' || offer.status !== 'ACTIVE') continue;
    const part = PartNormalizer.normalizePartNumber(offer.part_number);
    if (!part) continue;
    if (!expected.has(part)) expected.set(part, []);
    expected.get(part).push(offer);
  }
  assert.equal(lazy instanceof Map, true);
  assert.equal(lazy.size, expected.size);
  assert.deepEqual([...lazy.keys()].sort(), [...expected.keys()].sort());
  for (const [part, list] of expected) {
    assert.equal(lazy.has(part), true);
    assert.deepEqual(lazy.get(part), list);
  }
  assert.equal(lazy.get('99999999999'), undefined);
  assert.deepEqual([...lazy].map(([key]) => key).sort(), [...expected.keys()].sort());

  const rowsInfo = loadEbayRuntimeRows(storePath);
  assert.equal(rowsInfo.available, true);
  assert.equal(rowsInfo.total, 5);
  assert.equal(rowsInfo.active, 3);
  assert.equal(rowsInfo.rows.length, 3);
  assert.equal(rowsInfo.rows.every((row) => row.status === 'ACTIVE'), true);
  assert.equal(rowsInfo.rows.some((row) => 'product_evidence' in row), false, 'heavy product evidence is not retained');
  assert.equal(rowsInfo.rows.some((row) => row.shipping_status === 'CONFIRMED'), true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Phase 131A lazy German overlay produces the same confirmed offer and keeps Dutch facts', () => {
  const now = Date.parse('2026-12-07T00:00:00Z');
  const snapshot = loadGermanEvidenceSnapshot({ now });
  assert.ok(snapshot.total > 0, 'repository must contain at least one fresh German evidence record');
  const source = snapshot.byItem.values().next().value;
  const part = PartNormalizer.normalizePartNumber(source.part_number);
  assert.ok(part, 'source part must normalize to 11 digits');

  const dir = tempDir('p131a-lazy-overlay-');
  const storePath = path.join(dir, 'ebay_offers.json');
  const stored = {
    part_number: part,
    item_id: source.item_id,
    marketplace: 'EBAY_DE',
    status: 'ACTIVE',
    decision: 'ACCEPT',
    match_type: 'EXACT_MPN',
    title: source.title || 'STIHL test part',
    seller_name: 'seller',
    item_price: 12.5,
    ships_to_nl: true,
    shipping_status: 'CONFIRMED',
    shipping_evidence: { source: 'TEST_NL' }
  };
  fs.writeFileSync(storePath, JSON.stringify({ offers: [stored] }));

  const normal = new Map([[part, [{ ...stored }]]]);
  const normalResult = mergeGermanEvidenceIntoOfferMap(normal, { storePath, now });
  const lazy = loadEbayCachedOffers(storePath, { now });
  const lazyEntries = lazy.get(part);

  assert.equal(lazyEntries.length, normalResult.map.get(part).length);
  assert.deepEqual(lazyEntries, normalResult.map.get(part));
  assert.equal(lazyEntries[0].ships_to_de, true);
  assert.equal(lazyEntries[0].shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(lazyEntries[0].ships_to_nl, true, 'Dutch fact must stay intact');
  assert.equal(lazyEntries[0].de_activation.evidence_source, 'REPOSITORY_EVIDENCE_FALLBACK');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Phase 131A research archive skips active and dynamic files, then restores byte-for-byte', () => {
  const dir = tempDir('p131a-archive-');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'output', 'old'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  const safeRel = 'output/old/legacy_research_checkpoint_98765.json';
  const activeRel = 'output/active/runtime_report_active.json';
  const dynamicRel = 'output/product_checks_amazon_nl.json';
  fs.writeFileSync(path.join(dir, 'src', 'runtime.js'), `const p = '${activeRel}';\n`);
  fs.mkdirSync(path.join(dir, 'output', 'active'), { recursive: true });
  fs.writeFileSync(path.join(dir, activeRel), JSON.stringify({ active: true, padding: 'x'.repeat(200) }));
  fs.writeFileSync(path.join(dir, dynamicRel), JSON.stringify({ dynamic: true, padding: 'x'.repeat(200) }));
  const safeContent = JSON.stringify({ data: 'x'.repeat(1000) });
  fs.writeFileSync(path.join(dir, safeRel), safeContent);

  const plan = planResearchArchive({
    root: dir,
    minBytes: 100,
    trackedFiles: [safeRel, activeRel, dynamicRel]
  });
  assert.deepEqual(plan.files.map((entry) => entry.path), [safeRel]);
  assert.equal(plan.skipped.some((entry) => entry.path === activeRel && entry.reason === 'ACTIVE_REFERENCE'), true);
  assert.equal(plan.skipped.some((entry) => entry.path === dynamicRel && entry.reason === 'DYNAMIC_SCANNER_OR_RUNTIME_STORE'), true);

  const manifestRel = ARCHIVE_MANIFEST_REL;
  const applied = applyResearchArchive({ root: dir, manifestRel, plan });
  assert.equal(applied.archived.length, 1);
  assert.equal(fs.existsSync(path.join(dir, safeRel)), false);
  assert.equal(fs.existsSync(path.join(dir, `${safeRel}.gz`)), true);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, manifestRel), 'utf8'));
  assert.equal(manifest.entries.length, 1);
  assert.equal(manifest.entries[0].path, safeRel);

  const restored = restoreResearchArchive({ root: dir, manifestRel, file: safeRel });
  assert.deepEqual(restored.failed, []);
  assert.deepEqual(restored.restored, [safeRel]);
  assert.equal(fs.readFileSync(path.join(dir, safeRel), 'utf8'), safeContent);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('Phase 131A repository archive preserved evidence and protected active assets/workflows', () => {
  const manifestPath = path.join(rootDir, ARCHIVE_MANIFEST_REL);
  assert.equal(fs.existsSync(manifestPath), true, 'archive manifest must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.entries.length > 0);
  for (const entry of manifest.entries) {
    assert.equal(fs.existsSync(path.join(rootDir, entry.path)), false, `original must be archived: ${entry.path}`);
    assert.equal(fs.existsSync(path.join(rootDir, entry.archive_path)), true, `archive must exist: ${entry.archive_path}`);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  }
  assert.equal(fs.existsSync(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json')), true);
  assert.equal(fs.existsSync(path.join(rootDir, 'output', 'phase130', 'review_recovery.json')), true);
  assert.equal(fs.existsSync(path.join(rootDir, 'data', 'affiliate', 'de2_activation_report.json')), false);
  assert.equal(fs.existsSync(path.join(rootDir, 'data', 'affiliate', 'de2_activation_report.json.gz')), true);

  for (const rel of [
    '.github/workflows/ebay-daily-dispatch.yml',
    '.github/workflows/dual-market-expansion.yml',
    '.github/workflows/de-evidence-refresh.yml',
    '.github/workflows/de-evidence-monitor.yml',
    '.github/workflows/gsc-weekly.yml',
    '.github/workflows/wave8j-cloud-knowledge-activation.yml',
    '.github/workflows/wave10d-knowledge-verification.yml',
    '.github/workflows/ci.yml'
  ]) {
    assert.equal(fs.existsSync(path.join(rootDir, rel)), true, `protected workflow must stay active: ${rel}`);
  }
  assert.equal(fs.existsSync(path.join(rootDir, '.github/workflows/phase44c-r3-audit.yml')), false);
  assert.equal(fs.existsSync(path.join(rootDir, '.github/workflows/archive/phase44c-r3-audit.yml')), true);

  assert.equal(fs.existsSync(path.join(rootDir, 'app')), false);
  assert.equal(fs.existsSync(path.join(rootDir, 'lib', 'database.ts')), false);
  assert.equal(fs.existsSync(path.join(rootDir, 'components', 'tools', 'GietklokHelper.tsx')), false);
  assert.equal(fs.existsSync(path.join(rootDir, 'archive', 'legacy-nextjs', 'lib', 'database.ts')), true);
  assert.equal(fs.existsSync(path.join(rootDir, 'components', 'tools', 'GietklokHelper.js')), true);

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(Boolean(pkg.dependencies?.next || pkg.devDependencies?.next), false);
});
