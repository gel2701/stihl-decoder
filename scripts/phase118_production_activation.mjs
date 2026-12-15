#!/usr/bin/env node
/**
 * scripts/phase118_production_activation.mjs
 *
 * Phase 118 — run the bounded owner releases (118a*) through the existing
 * production `activate-released` route, one release at a time.
 *
 * Always run with `--dry-run` first. The dry run posts every release with
 * `dry_run=true`; nothing is written. Only then run `--apply` for the releases
 * whose dry run reported candidates that the server itself accepted.
 *
 * The script never invents an approval id: it reads the id from the committed
 * release document.
 *
 * Usage:
 *   node scripts/phase118_production_activation.mjs --dry-run
 *   node scripts/phase118_production_activation.mjs --dry-run --releases 118a1
 *   node scripts/phase118_production_activation.mjs --apply --releases 118a1
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dryRun = !apply;
const releasesArg = args.indexOf('--releases');
const only = releasesArg >= 0 ? String(args[releasesArg + 1] || '').split(',').filter(Boolean) : null;
const baseUrl = process.env.STIHL_PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl';
const adminKey = process.env.ADMIN_AUDIT_KEY || '';
const outDir = path.join(projectRoot, 'output', 'phase118', 'production');
fs.mkdirSync(outDir, { recursive: true });

if (!adminKey) {
  console.error('ADMIN_AUDIT_KEY is not set: the intern route needs it.');
  process.exit(1);
}

const releaseFiles = fs.readdirSync(path.join(projectRoot, 'data', 'affiliate'))
  .filter(name => /^amazon_owner_release_118a\d+\.json$/.test(name))
  .sort((a, b) => Number(a.match(/(\d+)\.json$/)[1]) - Number(b.match(/(\d+)\.json$/)[1]));

const summary = [];
for (const file of releaseFiles) {
  const doc = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'affiliate', file), 'utf8'));
  const release = file.replace('amazon_owner_release_', '').replace('.json', '');
  if (only && !only.includes(release)) continue;
  const url = `${baseUrl}/intern/amazon-continuous?action=activate-released&release=${encodeURIComponent(release)}&approval=${encodeURIComponent(doc.approval_id)}${dryRun ? '&dry_run=true' : ''}`;
  let payload = null;
  let httpStatus = null;
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'x-admin-key': adminKey } });
    httpStatus = response.status;
    payload = await response.json();
  } catch (error) {
    payload = { error: String(error.message || error) };
  }
  const entry = {
    release,
    approval_id: doc.approval_id,
    dry_run: dryRun,
    http_status: httpStatus,
    applied: payload?.applied ?? null,
    reason: payload?.reason ?? null,
    evaluated: payload?.evaluated ?? null,
    activated: payload?.activated ?? null,
    already_active: payload?.already_active ?? null,
    needs_evidence: payload?.needs_evidence ?? null,
    rejected: payload?.rejected ?? null,
    results: Array.isArray(payload?.results) ? payload.results : []
  };
  summary.push(entry);
  fs.writeFileSync(
    path.join(outDir, `${dryRun ? 'dryrun' : 'activate'}_${release}.json`),
    JSON.stringify({ request: { release, approval_id: doc.approval_id, dry_run: dryRun }, response: payload }, null, 2) + '\n',
    'utf8'
  );
  console.log(JSON.stringify({
    release,
    http_status: httpStatus,
    applied: entry.applied,
    reason: entry.reason,
    evaluated: entry.evaluated,
    activated: entry.activated,
    already_active: entry.already_active,
    needs_evidence: entry.needs_evidence,
    rejected: entry.rejected,
    results: entry.results
  }));
}

const totals = summary.reduce((acc, entry) => {
  acc.evaluated += entry.evaluated || 0;
  acc.activated += entry.activated || 0;
  acc.already_active += entry.already_active || 0;
  acc.needs_evidence += entry.needs_evidence || 0;
  acc.rejected += entry.rejected || 0;
  return acc;
}, { evaluated: 0, activated: 0, already_active: 0, needs_evidence: 0, rejected: 0 });

fs.writeFileSync(
  path.join(outDir, `${dryRun ? 'dryrun' : 'activate'}_summary.json`),
  JSON.stringify({ generated_at: new Date().toISOString(), dry_run: dryRun, releases: summary.length, totals, summary }, null, 2) + '\n',
  'utf8'
);
console.log(JSON.stringify({ dry_run: dryRun, releases: summary.length, totals }, null, 2));
