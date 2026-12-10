/**
 * CI/CD Acceleration & Smart Testing Contract Tests
 *
 * Verifies deterministic LPT duration-weighted sharding across >= 4 runners,
 * co-located test group preservation, strict central result aggregation, and
 * data/seed.cjs SHA-256 cache skip verification.
 */

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildSuiteShards, currentProductionSuites } from './run_current_production_tests.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runRunner(args) {
  return spawnSync(process.execPath, ['tests/run_current_production_tests.js', ...args], {
    cwd: rootDir,
    encoding: 'utf8'
  });
}

console.log('🧪 Testing CI/CD sharding, aggregation, and seed cache contracts...');

// 1. Deterministic 4-shard and 6-shard partition covers 100% of currentProductionSuites
for (const shardCount of [4, 6]) {
  const shardsA = buildSuiteShards(shardCount);
  const shardsB = buildSuiteShards(shardCount);
  assert.deepStrictEqual(shardsA, shardsB, `buildSuiteShards(${shardCount}) must be deterministic`);
  assert.strictEqual(shardsA.length, shardCount);

  const flat = shardsA.flatMap((s) => s.suites);
  assert.strictEqual(
    flat.length,
    currentProductionSuites.length,
    `Shard count ${shardCount} must cover every suite (${flat.length} vs ${currentProductionSuites.length})`
  );
  assert.strictEqual(new Set(flat).size, currentProductionSuites.length, 'Zero duplicate suites allowed across shards');
  for (const s of currentProductionSuites) {
    assert(flat.includes(s), `Missing suite in ${shardCount}-shard plan: ${s}`);
  }
  for (let i = 0; i < shardCount; i++) {
    assert(shardsA[i].suites.length > 0, `Shard ${i + 1}/${shardCount} must be non-empty`);
  }

  // Co-located artifact-mutating suite groups remain in the same shard
  const shardOf = (suite) => shardsA.findIndex((s) => s.suites.includes(suite));
  assert.strictEqual(
    shardOf('tests/phase53a_serial_evidence_import.test.js'),
    shardOf('tests/phase53a_reproducibility.test.js'),
    'Phase 53A suites must be co-located in the same shard'
  );
  assert.strictEqual(
    shardOf('tests/phase66a_batch250.test.js'),
    shardOf('tests/phase80_3_shipping_recovery.test.js'),
    'Phase 66A and Phase 80_3 shipping recovery suites must be co-located'
  );
}

// 2. Aggregator passes only when 100% of shards and suites pass with zero missing/duplicate suites
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stihl-ci-agg-'));
try {
  const shards = buildSuiteShards(6);
  const completeDir = path.join(tmpRoot, 'complete');
  fs.mkdirSync(completeDir, { recursive: true });
  shards.forEach((s, idx) => {
    fs.writeFileSync(
      path.join(completeDir, `shard-${idx + 1}.json`),
      JSON.stringify({
        shard: idx + 1,
        totalShards: 6,
        totalSuitesExpectedInShard: s.suites.length,
        passed: s.suites.length,
        failed: 0,
        durationMs: 1000,
        results: s.suites.map((suite) => ({ suite, status: 'PASS', duration: 10 }))
      }),
      'utf8'
    );
  });

  const okRes = runRunner([`--aggregate-dir=${completeDir}`, '--expected-shards=6']);
  assert.strictEqual(okRes.status, 0, `Complete aggregation should pass: ${okRes.stderr}\n${okRes.stdout}`);

  // Missing shard must fail
  const missingShardDir = path.join(tmpRoot, 'missing-shard');
  fs.cpSync(completeDir, missingShardDir, { recursive: true });
  fs.unlinkSync(path.join(missingShardDir, 'shard-6.json'));
  const missingRes = runRunner([`--aggregate-dir=${missingShardDir}`, '--expected-shards=6']);
  assert.notStrictEqual(missingRes.status, 0, 'Missing shard must fail aggregation');

  // Failed suite inside a shard must fail
  const failedSuiteDir = path.join(tmpRoot, 'failed-suite');
  fs.cpSync(completeDir, failedSuiteDir, { recursive: true });
  const shard1Path = path.join(failedSuiteDir, 'shard-1.json');
  const shard1Doc = JSON.parse(fs.readFileSync(shard1Path, 'utf8'));
  shard1Doc.results[0].status = 'FAIL';
  shard1Doc.results[0].exitCode = 1;
  shard1Doc.failed = 1;
  fs.writeFileSync(shard1Path, JSON.stringify(shard1Doc), 'utf8');
  const failRes = runRunner([`--aggregate-dir=${failedSuiteDir}`, '--expected-shards=6']);
  assert.notStrictEqual(failRes.status, 0, 'Failed suite must fail aggregation');

  // Missing single suite inside complete shards must fail
  const missingSuiteDir = path.join(tmpRoot, 'missing-suite');
  fs.cpSync(completeDir, missingSuiteDir, { recursive: true });
  const shard2Path = path.join(missingSuiteDir, 'shard-2.json');
  const shard2Doc = JSON.parse(fs.readFileSync(shard2Path, 'utf8'));
  shard2Doc.results.pop();
  fs.writeFileSync(shard2Path, JSON.stringify(shard2Doc), 'utf8');
  const missingSuiteRes = runRunner([`--aggregate-dir=${missingSuiteDir}`, '--expected-shards=6']);
  assert.notStrictEqual(missingSuiteRes.status, 0, 'Missing suite must fail aggregation');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// 3. Seed SHA-256 stamp cache hit skips full rebuild cleanly when DB is up to date
if (fs.existsSync(path.join(rootDir, 'data', 'stihl_database.db')) && fs.existsSync(path.join(rootDir, 'data', '.seed_stamp.json'))) {
  // A suite that ran earlier in the same shard may have rebuilt the SQLite file,
  // which leaves the stamp behind the database. One warm-up run restores the
  // stamp; the contract under test is that the *next* run is a cache hit, and
  // that is what the assertions below measure.
  spawnSync(process.execPath, ['data/seed.cjs'], { cwd: rootDir, encoding: 'utf8' });
  const t0 = Date.now();
  const seedHit = spawnSync(process.execPath, ['data/seed.cjs'], {
    cwd: rootDir,
    encoding: 'utf8'
  });
  const seedMs = Date.now() - t0;
  assert.strictEqual(seedHit.status, 0, `seed.cjs failed: ${seedHit.stderr}`);
  assert(
    seedHit.stdout.includes('up-to-date (SHA-256 hash verified)'),
    `Expected SHA-256 cache hit message, got: ${seedHit.stdout}`
  );
  assert(seedMs < 5000, `Expected SHA-256 cache hit < 5000ms, got ${seedMs}ms`);
}

console.log(`✅ Verified 100% shard coverage (${currentProductionSuites.length} suites), strict aggregation, and seed SHA-256 cache.`);
