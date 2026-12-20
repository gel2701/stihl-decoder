#!/usr/bin/env node
/**
 * Phase 131A — repository inventory & classification.
 *
 * Classifies every tracked file as production-critical, evidence-registration,
 * test-fixture, historical-archive or reproducible-research-output. Writes the
 * inventory to output/phase131a/repository_inventory.json.
 *
 * Usage: node scripts/phase131a_repository_inventory.mjs [--out=path]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planResearchArchive } from './phase131a_research_archive.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const RUNTIME_DATA_FILES = new Set([
  'data/stihl_database.json',
  'data/public_evidence_facts.json',
  'data/verified_specifications.json',
  'data/canonical_manifest.json',
  'data/parts_catalog.json',
  'data/parts_supersessions.json',
  'data/parts_section_enrichment.json',
  'data/parts_model_configurations.json',
  'data/model_part_fitment_section_contexts.json',
  'data/part_fitment_scope_resolutions.json',
  'data/model_part_fitments.json',
  'data/part_fitment_evidence.json',
  'data/official_serial_anchors.json',
  'data/official_serial_input_aliases.json',
  'data/affiliate/ebay_offers.json',
  'data/affiliate/verified_amazon_registry.json',
  'data/affiliate/amazon_active_overlay.json',
  'data/affiliate/ebay_shipping_evidence.json',
  'data/affiliate/ebay_evidence_registry.json',
  'data/affiliate/amazon_part_offers.json'
]);

const RUNTIME_DATA_PREFIXES = [
  'data/parts/',
  'data/seo/'
];

/**
 * @param {string} relPath
 * @returns {'production-critical'|'evidence-registration'|'test-fixture'|'historical-archive'|'reproducible-research-output'}
 */
export function classifyTrackedFile(relPath) {
  const rel = relPath.replace(/\\/g, '/');
  if (rel.startsWith('archive/') || rel.startsWith('.github/workflows/archive/')) return 'historical-archive';
  if (rel.endsWith('.gz')) return 'historical-archive';
  if (rel.startsWith('tests/') || rel.startsWith('fixtures/') || rel.includes('/__fixtures__/')) return 'test-fixture';
  if (rel.startsWith('output/')) return 'reproducible-research-output';
  if (rel === 'server.js' || rel === 'package.json' || rel === 'package-lock.json') return 'production-critical';
  if (rel.startsWith('src/') || rel.startsWith('components/') || rel.startsWith('lib/') || rel.startsWith('public/') || rel.startsWith('css/') || rel.startsWith('scripts/') || rel.startsWith('.github/workflows/')) {
    return 'production-critical';
  }
  if (rel.startsWith('data/')) {
    if (RUNTIME_DATA_FILES.has(rel)) return 'production-critical';
    if (RUNTIME_DATA_PREFIXES.some((prefix) => rel.startsWith(prefix))) return 'production-critical';
    return 'evidence-registration';
  }
  if (rel.startsWith('reports/') || rel.startsWith('artifacts/') || rel.startsWith('docs/') || rel.startsWith('.agents/')) {
    return 'evidence-registration';
  }
  if (rel.startsWith('app/') || rel.startsWith('lib/')) return 'production-critical';
  // Root documentation, policies and phase reports are evidence/registration.
  if (/\.(md|json|txt)$/i.test(rel)) return 'evidence-registration';
  return 'evidence-registration';
}

export function buildRepositoryInventory({ root = REPO_ROOT, includeArchivePlan = true } = {}) {
  const tracked = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024
  }).toString('utf8').split('\0').filter(Boolean);

  const categories = {};
  const groups = {};
  const topFiles = [];
  let totalBytes = 0;
  let existingFiles = 0;

  for (const rel of tracked) {
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.statSync(abs); } catch { continue; }
    if (!stat.isFile()) continue;
    existingFiles += 1;
    totalBytes += stat.size;
    const category = classifyTrackedFile(rel);
    if (!categories[category]) categories[category] = { files: 0, bytes: 0 };
    categories[category].files += 1;
    categories[category].bytes += stat.size;
    const first = rel.split('/')[0];
    const groupKey = rel.includes('/') ? (first === 'data' ? `data/${rel.split('/')[1]}` : first) : '(root)';
    if (!groups[groupKey]) groups[groupKey] = { files: 0, bytes: 0 };
    groups[groupKey].files += 1;
    groups[groupKey].bytes += stat.size;
    topFiles.push({ path: rel, bytes: stat.size, category });
  }

  for (const value of Object.values(categories)) value.mb = Number((value.bytes / 1048576).toFixed(2));
  const groupRows = Object.fromEntries(
    Object.entries(groups)
      .sort((a, b) => b[1].bytes - a[1].bytes)
      .map(([key, value]) => [key, { files: value.files, bytes: value.bytes, mb: Number((value.bytes / 1048576).toFixed(2)) }])
  );

  const inventory = {
    schema_version: 'phase131a-repository-inventory-v1',
    generated_at: new Date().toISOString(),
    branch: (() => { try { return execFileSync('git', ['branch', '--show-current'], { cwd: root }).toString().trim(); } catch { return null; } })(),
    head: (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(); } catch { return null; } })(),
    tracked_files: tracked.length,
    existing_tracked_files: existingFiles,
    total_bytes: totalBytes,
    total_mb: Number((totalBytes / 1048576).toFixed(2)),
    categories,
    groups: groupRows,
    largest_tracked_files: topFiles.sort((a, b) => b.bytes - a.bytes).slice(0, 40).map((entry) => ({
      ...entry,
      mb: Number((entry.bytes / 1048576).toFixed(2))
    }))
  };

  if (includeArchivePlan) {
    const plan = planResearchArchive({ root });
    inventory.archive_plan_summary = {
      safe_candidates: plan.safe_candidates,
      safe_mb: plan.safe_mb,
      estimated_gzip_mb: plan.estimated_gzip_mb,
      skipped_count: plan.skipped_count,
      skipped_dynamic_count: plan.skipped_dynamic_count,
      skipped_active_reference_count: plan.skipped_active_reference_count
    };
  }
  return inventory;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const outArg = process.argv.find((value) => value.startsWith('--out='));
  const outRel = outArg ? outArg.slice('--out='.length) : 'output/phase131a/repository_inventory.json';
  const inventory = buildRepositoryInventory();
  const outAbs = path.resolve(REPO_ROOT, outRel);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.writeFileSync(outAbs, JSON.stringify(inventory, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    out: path.relative(REPO_ROOT, outAbs),
    tracked_files: inventory.existing_tracked_files,
    total_mb: inventory.total_mb,
    categories: inventory.categories,
    groups: Object.fromEntries(Object.entries(inventory.groups).slice(0, 12)),
    archive_plan_summary: inventory.archive_plan_summary
  }, null, 2));
}
