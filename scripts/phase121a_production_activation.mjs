#!/usr/bin/env node
/**
 * scripts/phase121a_production_activation.mjs
 *
 * Phase 121A — run the bounded owner release 121a1 through the existing
 * production `activate-released` route. Always use --dry-run first; only then
 * run --apply after the dry run reported candidates the server accepted.
 *
 * The admin key is read from the ADMIN_AUDIT_KEY environment variable and is
 * never printed or written to an output file.
 *
 * Usage:
 *   ADMIN_AUDIT_KEY=... node scripts/phase121a_production_activation.mjs --dry-run
 *   ADMIN_AUDIT_KEY=... node scripts/phase121a_production_activation.mjs --apply
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dryRun = !apply;
const release = '121a1';
const baseUrl = process.env.STIHL_PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl';
const adminKey = process.env.ADMIN_AUDIT_KEY || '';
const outDir = path.join(projectRoot, 'output', 'phase121a');
fs.mkdirSync(outDir, { recursive: true });

if (!adminKey) {
  console.error('ADMIN_AUDIT_KEY is not set: the intern route needs it.');
  process.exit(1);
}

const doc = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${release}.json`), 'utf8'));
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

const out = {
  schema_version: 'phase121a-release-activation-v1',
  generated_at: new Date().toISOString(),
  request: { release, approval_id: doc.approval_id, dry_run: dryRun, url: `${baseUrl}/intern/amazon-continuous?action=activate-released&release=${release}` },
  http_status: httpStatus,
  response: payload
};
fs.writeFileSync(path.join(outDir, `release_${release}_${dryRun ? 'dryrun' : 'apply'}.json`), JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  dry_run: dryRun,
  http_status: httpStatus,
  applied: payload?.applied ?? null,
  reason: payload?.reason ?? null,
  evaluated: payload?.evaluated ?? null,
  activated: payload?.activated ?? null,
  already_active: payload?.already_active ?? null,
  needs_evidence: payload?.needs_evidence ?? null,
  rejected: payload?.rejected ?? null,
  results: payload?.results ?? null
}, null, 2));
