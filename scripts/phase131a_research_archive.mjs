#!/usr/bin/env node
/**
 * Phase 131A — safe research-output archiving.
 *
 * Archives only reproducible research output that is NOT referenced by active
 * production code, tests, active workflows or package scripts. Historical
 * scripts may still reference an archived file; `--restore` recreates the
 * original byte-for-byte from the gzip archive (verified by SHA-256).
 *
 * Files matching dynamic scanner patterns are never archived. Current-phase
 * output (`output/phase131a/`) is always excluded.
 *
 * Commands:
 *   node scripts/phase131a_research_archive.mjs --plan
 *   node scripts/phase131a_research_archive.mjs --apply
 *   node scripts/phase131a_research_archive.mjs --restore --file=output/old/file.json
 *   node scripts/phase131a_research_archive.mjs --restore-all
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ARCHIVE_MANIFEST_REL = 'output/phase131a/research_archive_manifest.json';
export const DEFAULT_MIN_BYTES = 512 * 1024;

// Never archive files consumed by dynamic engines or runtime stores.
const DYNAMIC_PATTERNS = [
  /(?:^|\/)product_checks_amazon_[^/]*$/i,
  /(?:^|\/)search_hits_amazon_[^/]*$/i,
  /(?:^|\/)dealer_evidence\.json$/i,
  /(?:^|\/)review_recovery\.json$/i,
  /(?:^|\/)live_status\.json$/i,
  /(?:^|\/)ebay_offers\.json$/i,
  /(?:^|\/)ebay_shipping_evidence\.json$/i,
  /(?:^|\/)ebay_evidence_registry\.json$/i,
  /(?:^|\/)verified_amazon_registry\.json$/i,
  /(?:^|\/)amazon_active_overlay\.json$/i,
  /(?:^|\/)de_ebay_evidence\.json$/i,
  /(?:^|\/)amazon_part_offers\.json$/i,
  /(?:^|\/)DUAL_MARKET_REPORT\.json$/i
];

function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function listTrackedFiles(root = REPO_ROOT) {
  const raw = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024
  }).toString('utf8');
  return raw.split('\0').filter(Boolean);
}

function walkFiles(root, relativeDir) {
  const abs = path.join(root, relativeDir);
  if (!fs.existsSync(abs)) return [];
  const stat = fs.statSync(abs);
  if (stat.isFile()) return [relativeDir];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(root, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

/**
 * Active code is everything that can run production, CI or tests. Historical
 * scripts are deliberately excluded so research checkpoints can be archived;
 * they can restore their inputs on demand.
 */
export function activeReferenceCorpus(root = REPO_ROOT) {
  const files = [];
  const topFiles = ['server.js', 'package.json'];
  for (const rel of topFiles) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) files.push(rel);
  }
  for (const dir of ['src', 'tests', 'components', 'lib', 'public', 'app']) {
    for (const rel of walkFiles(root, dir)) files.push(rel);
  }
  const workflowsDir = path.join(root, '.github', 'workflows');
  if (fs.existsSync(workflowsDir)) {
    for (const entry of fs.readdirSync(workflowsDir, { withFileTypes: true })) {
      if (entry.isFile() && /\.ya?ml$/i.test(entry.name)) files.push(path.join('.github', 'workflows', entry.name));
    }
  }
  const corpus = [];
  for (const rel of files) {
    const abs = path.join(root, rel);
    try {
      corpus.push({ path: toPosix(rel), content: fs.readFileSync(abs, 'utf8') });
    } catch {
      // Binary or unreadable active file; skip.
    }
  }
  return corpus;
}

function historicalScriptCorpus(root = REPO_ROOT) {
  const corpus = [];
  for (const rel of walkFiles(root, 'scripts')) {
    try {
      corpus.push({ path: toPosix(rel), content: fs.readFileSync(path.join(root, rel), 'utf8') });
    } catch {
      // skip binaries
    }
  }
  return corpus;
}

export function isDynamicScannerPath(relPath) {
  const rel = toPosix(relPath);
  return DYNAMIC_PATTERNS.some((pattern) => pattern.test(rel));
}

function referencesPath(content, rel, basename) {
  if (content.includes(rel)) return true;
  return basename.length >= 8 && content.includes(basename);
}

/**
 * @param {{ root?: string, minBytes?: number, activeCorpus?: Array<{path:string,content:string}> }} [options]
 */
export function planResearchArchive(options = {}) {
  const root = options.root || REPO_ROOT;
  const minBytes = Number.isFinite(options.minBytes) ? options.minBytes : DEFAULT_MIN_BYTES;
  const tracked = Array.isArray(options.trackedFiles) ? options.trackedFiles : listTrackedFiles(root);
  const activeCorpus = options.activeCorpus || activeReferenceCorpus(root);
  const scriptCorpus = options.scriptCorpus || historicalScriptCorpus(root);
  const safe = [];
  const skipped = [];

  const candidatePaths = tracked.filter((rel) => {
    if (rel.startsWith('output/phase131a/')) return false;
    if (rel.endsWith('.gz')) return false;
    if (!rel.startsWith('output/') && rel !== 'data/affiliate/de2_activation_report.json') return false;
    return true;
  });

  for (const rel of candidatePaths) {
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(abs); } catch { continue; }
    if (!stat.isFile() || stat.size < minBytes) continue;
    if (isDynamicScannerPath(rel)) {
      skipped.push({ path: rel, bytes: stat.size, reason: 'DYNAMIC_SCANNER_OR_RUNTIME_STORE' });
      continue;
    }
    const basename = path.basename(rel);
    const activeRefs = activeCorpus
      .filter((entry) => referencesPath(entry.content, rel, basename))
      .map((entry) => entry.path);
    if (activeRefs.length > 0) {
      skipped.push({ path: rel, bytes: stat.size, reason: 'ACTIVE_REFERENCE', active_refs: activeRefs.slice(0, 5) });
      continue;
    }
    const scriptRefs = scriptCorpus
      .filter((entry) => referencesPath(entry.content, rel, basename))
      .map((entry) => entry.path);
    const original = fs.readFileSync(abs);
    const compressed = zlib.gzipSync(original, { level: 9, mtime: 0 });
    safe.push({
      path: rel,
      archive_path: `${rel}.gz`,
      original_bytes: stat.size,
      estimated_gzip_bytes: compressed.length,
      sha256: sha256Hex(original),
      referenced_by_historical_scripts: scriptRefs.slice(0, 5),
      historical_script_reference_count: scriptRefs.length
    });
  }

  safe.sort((a, b) => b.original_bytes - a.original_bytes);
  const safeBytes = safe.reduce((sum, entry) => sum + entry.original_bytes, 0);
  const gzipBytes = safe.reduce((sum, entry) => sum + entry.estimated_gzip_bytes, 0);
  return {
    schema_version: 'phase131a-research-archive-plan-v1',
    generated_at: new Date().toISOString(),
    min_bytes: minBytes,
    active_corpus_files: activeCorpus.length,
    candidates_scanned: candidatePaths.length,
    safe_candidates: safe.length,
    safe_bytes: safeBytes,
    safe_mb: Number((safeBytes / 1048576).toFixed(2)),
    estimated_gzip_bytes: gzipBytes,
    estimated_gzip_mb: Number((gzipBytes / 1048576).toFixed(2)),
    skipped_count: skipped.length,
    skipped_dynamic_count: skipped.filter((entry) => entry.reason === 'DYNAMIC_SCANNER_OR_RUNTIME_STORE').length,
    skipped_active_reference_count: skipped.filter((entry) => entry.reason === 'ACTIVE_REFERENCE').length,
    files: safe,
    skipped: skipped.sort((a, b) => b.bytes - a.bytes)
  };
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * @param {{ root?: string, manifestRel?: string, plan?: Object, minBytes?: number }} [options]
 */
export function applyResearchArchive(options = {}) {
  const root = options.root || REPO_ROOT;
  const manifestRel = options.manifestRel || ARCHIVE_MANIFEST_REL;
  const manifestAbs = path.join(root, manifestRel);
  const plan = options.plan || planResearchArchive({ root, minBytes: options.minBytes });
  let manifest = { schema_version: 'phase131a-research-archive-manifest-v1', entries: [] };
  try {
    if (fs.existsSync(manifestAbs)) manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
  } catch {
    // start a fresh manifest if unreadable
  }
  const byPath = new Map((manifest.entries || []).map((entry) => [entry.path, entry]));
  const archived = [];
  const failed = [];

  for (const candidate of plan.files || []) {
    const originalAbs = path.join(root, candidate.path);
    const archiveAbs = path.join(root, candidate.archive_path);
    try {
      if (!fs.existsSync(originalAbs)) continue;
      if (fs.existsSync(archiveAbs)) {
        // An archive already exists: verify it matches the original before
        // deleting the duplicate original. Otherwise leave both untouched.
        const existing = fs.readFileSync(archiveAbs);
        const unpacked = zlib.gunzipSync(existing);
        if (sha256Hex(unpacked) !== candidate.sha256) {
          failed.push({ path: candidate.path, error: 'EXISTING_ARCHIVE_CHECKSUM_MISMATCH' });
          continue;
        }
      } else {
        const original = fs.readFileSync(originalAbs);
        const compressed = zlib.gzipSync(original, { level: 9, mtime: 0 });
        const tmp = `${archiveAbs}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, compressed);
        fs.renameSync(tmp, archiveAbs);
        const unpacked = zlib.gunzipSync(fs.readFileSync(archiveAbs));
        if (sha256Hex(unpacked) !== candidate.sha256) {
          fs.rmSync(archiveAbs, { force: true });
          failed.push({ path: candidate.path, error: 'CHECKSUM_MISMATCH_AFTER_GZIP' });
          continue;
        }
      }
      fs.rmSync(originalAbs, { force: true });
      const entry = {
        path: candidate.path,
        archive_path: candidate.archive_path,
        sha256: candidate.sha256,
        original_bytes: candidate.original_bytes,
        archive_bytes: fs.statSync(archiveAbs).size,
        archived_at: new Date().toISOString()
      };
      byPath.set(entry.path, entry);
      archived.push(entry);
    } catch (error) {
      failed.push({ path: candidate.path, error: error.message });
    }
  }

  manifest = {
    schema_version: 'phase131a-research-archive-manifest-v1',
    updated_at: new Date().toISOString(),
    restore_command: 'node scripts/phase131a_research_archive.mjs --restore-all',
    entries: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
  };
  writeJsonAtomic(manifestAbs, manifest);
  return { manifest_rel: manifestRel, archived, failed, manifest_entry_count: manifest.entries.length };
}

/**
 * @param {{ root?: string, manifestRel?: string, file?: string|null }} [options]
 */
export function restoreResearchArchive(options = {}) {
  const root = options.root || REPO_ROOT;
  const manifestRel = options.manifestRel || ARCHIVE_MANIFEST_REL;
  const manifestAbs = path.join(root, manifestRel);
  if (!fs.existsSync(manifestAbs)) return { restored: [], failed: [{ error: 'MANIFEST_NOT_FOUND' }] };
  const manifest = JSON.parse(fs.readFileSync(manifestAbs, 'utf8'));
  const restored = [];
  const failed = [];
  const entries = (manifest.entries || []).filter((entry) => !options.file || entry.path === options.file);
  for (const entry of entries) {
    const archiveAbs = path.join(root, entry.archive_path);
    const originalAbs = path.join(root, entry.path);
    try {
      if (!fs.existsSync(archiveAbs)) {
        failed.push({ path: entry.path, error: 'ARCHIVE_NOT_FOUND' });
        continue;
      }
      const unpacked = zlib.gunzipSync(fs.readFileSync(archiveAbs));
      if (sha256Hex(unpacked) !== entry.sha256) {
        failed.push({ path: entry.path, error: 'CHECKSUM_MISMATCH' });
        continue;
      }
      if (fs.existsSync(originalAbs) && sha256Hex(fs.readFileSync(originalAbs)) !== entry.sha256) {
        failed.push({ path: entry.path, error: 'ORIGINAL_DIFFERS_FROM_ARCHIVE' });
        continue;
      }
      fs.mkdirSync(path.dirname(originalAbs), { recursive: true });
      const tmp = `${originalAbs}.${process.pid}.restore.tmp`;
      fs.writeFileSync(tmp, unpacked);
      fs.renameSync(tmp, originalAbs);
      restored.push(entry.path);
    } catch (error) {
      failed.push({ path: entry.path, error: error.message });
    }
  }
  return { restored, failed };
}

function arg(name, fallback = null) {
  const key = `${name}=`;
  const hit = process.argv.find((value) => value.startsWith(key));
  return hit ? hit.slice(key.length) : fallback;
}

function printPlan(plan) {
  console.log(`Safe archive candidates: ${plan.safe_candidates} files, ${plan.safe_mb} MB -> ~${plan.estimated_gzip_mb} MB gzip`);
  console.log(`Skipped: ${plan.skipped_count} (${plan.skipped_dynamic_count} dynamic/runtime, ${plan.skipped_active_reference_count} active references)`);
  for (const entry of plan.files.slice(0, 20)) {
    console.log(`  ${(entry.original_bytes / 1048576).toFixed(2).padStart(7)} MB -> ${(entry.estimated_gzip_bytes / 1048576).toFixed(2).padStart(6)} MB  ${entry.path}${entry.historical_script_reference_count ? `  (historische scripts: ${entry.historical_script_reference_count})` : ''}`);
  }
  if (plan.files.length > 20) console.log(`  ... +${plan.files.length - 20} more`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const root = arg('--root') || REPO_ROOT;
  const manifestRel = arg('--manifest') || (root === REPO_ROOT ? ARCHIVE_MANIFEST_REL : 'output/phase131a/research_archive_manifest.json');
  if (process.argv.includes('--restore-all') || process.argv.includes('--restore')) {
    const result = restoreResearchArchive({ root, manifestRel, file: arg('--file') });
    console.log(JSON.stringify(result, null, 2));
    if (result.failed.length > 0) process.exitCode = 1;
  } else if (process.argv.includes('--apply')) {
    const minBytes = Number(arg('--min-bytes', DEFAULT_MIN_BYTES));
    const plan = planResearchArchive({ root, minBytes });
    printPlan(plan);
    const result = applyResearchArchive({ root, manifestRel, plan });
    console.log(JSON.stringify({
      manifest_rel: manifestRel,
      manifest_entry_count: result.manifest_entry_count,
      archived_count: result.archived.length,
      archived_bytes: result.archived.reduce((sum, entry) => sum + entry.original_bytes, 0),
      archive_bytes: result.archived.reduce((sum, entry) => sum + entry.archive_bytes, 0),
      failed: result.failed
    }, null, 2));
    if (result.failed.length > 0) process.exitCode = 1;
  } else {
    const minBytes = Number(arg('--min-bytes', DEFAULT_MIN_BYTES));
    const plan = planResearchArchive({ root, minBytes });
    printPlan(plan);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ ...plan, files: plan.files.slice(0, 200), skipped: plan.skipped.slice(0, 50) }, null, 2));
    }
  }
}
