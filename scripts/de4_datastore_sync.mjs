/**
 * scripts/de4_datastore_sync.mjs
 *
 * Phase DE-4 — repair tool for the persistent production affiliate store.
 *
 * The German shipping evidence from DE-2/DE-2B lives in the repository store
 * (`data/affiliate/ebay_offers.json`). On Render the application reads the
 * persistent store instead (`AFFILIATE_DATA_DIR`, `EBAY_OFFER_STORE_PATH`,
 * `RENDER_DISK_PATH` or `/var/data`), so a deployment alone does not move that
 * evidence. This script merges the German evidence into the store that the
 * application actually reads.
 *
 * Safety rules:
 *   - dry run by default; nothing is written without --apply,
 *   - never deletes an offer,
 *   - never rewrites price, title or affiliate URLs of existing offers,
 *   - never downgrades an existing confirmation,
 *   - writes a timestamped backup before the atomic replace.
 *
 * Usage:
 *   node scripts/de4_datastore_sync.mjs                      # dry run, resolved store
 *   node scripts/de4_datastore_sync.mjs --apply              # merge + backup + write
 *   node scripts/de4_datastore_sync.mjs --target /var/data/affiliate/ebay_offers.json
 *   node scripts/de4_datastore_sync.mjs --json
 *
 * Exit codes: 0 success (including a clean dry run), 2 target/store problem.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getEbayOfferStorePath, resolveStorageRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { applyGermanEvidenceSync, planGermanEvidenceSync } from './de4_production_verification.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de4_datastore_sync.json');
const SOURCE_PATH = path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const jsonOnly = args.includes('--json');
const targetArgIndex = args.indexOf('--target');
const sourceArgIndex = args.indexOf('--source');

const targetPath = targetArgIndex >= 0
  ? path.resolve(args[targetArgIndex + 1])
  : getEbayOfferStorePath();
const sourcePath = sourceArgIndex >= 0
  ? path.resolve(args[sourceArgIndex + 1])
  : SOURCE_PATH;
const storage = resolveStorageRoot();

function fail(message) {
  console.error(`DE-4 datastore sync: ${message}`);
  process.exit(2);
}

function readStore(filePath, label) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(`${label} is geen geldige JSON (${filePath}): ${error.message}`);
  }
  return null;
}

const source = readStore(sourcePath, 'repository-store');
if (!source || !Array.isArray(source.offers)) fail(`repository-store ontbreekt of heeft geen offers: ${sourcePath}`);

const samePath = path.resolve(sourcePath) === path.resolve(targetPath);
const target = samePath ? source : readStore(targetPath, 'productie-store');

const plan = planGermanEvidenceSync(source, target || { offers: [] });

const report = {
  phase: 'DE-4',
  generated_at: new Date().toISOString(),
  mode: apply ? 'APPLY' : 'DRY_RUN',
  storage: { root: storage.root, source: storage.source, persistent: storage.persistent },
  source_path: sourcePath,
  target_path: targetPath,
  target_exists: Boolean(target),
  same_path: samePath,
  before: {
    target_offers: Array.isArray(target?.offers) ? target.offers.length : 0,
    target_de_confirmed: Array.isArray(target?.offers) ? target.offers.filter(offer => offer.ships_to_de === true).length : 0,
    source_de_confirmed: plan.sourceConfirmed
  },
  plan: {
    added: plan.added.length,
    patched: plan.patched.length,
    already_confirmed: plan.alreadyConfirmed,
    changed: plan.changed
  }
};

let writtenTo = null;
if (apply && !samePath && plan.changed > 0) {
  const nextStore = target
    ? applyGermanEvidenceSync(target, plan)
    : { ...source, updated_at: new Date().toISOString() };

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (target) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = `${targetPath}.bak-${stamp}`;
    fs.copyFileSync(targetPath, backupPath);
    report.backup_path = backupPath;
  }
  const tempPath = `${targetPath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(nextStore, null, 2)}\n`);
  fs.renameSync(tempPath, targetPath);
  writtenTo = targetPath;

  const reloaded = readStore(targetPath, 'productie-store');
  report.after = {
    target_offers: Array.isArray(reloaded?.offers) ? reloaded.offers.length : 0,
    target_de_confirmed: Array.isArray(reloaded?.offers) ? reloaded.offers.filter(offer => offer.ships_to_de === true).length : 0
  };
} else {
  report.after = report.before;
}

report.written_to = writtenTo;

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`);

if (!jsonOnly) {
  console.log('===============================================================');
  console.log(`DE-4 DATASTORE SYNC — ${report.mode}`);
  console.log('===============================================================');
  console.log(`Opslag:        ${storage.root} (${storage.source}${storage.persistent ? ', persistent' : ', niet persistent'})`);
  console.log(`Bron:          ${sourcePath}`);
  console.log(`Doel:          ${targetPath}${target ? '' : ' (bestaat nog niet)'}`);
  console.log(`Repository:    ${plan.sourceConfirmed} bevestigde Duitse aanbiedingen`);
  console.log(`Doel vooraf:   ${report.before.target_offers} aanbiedingen, ${report.before.target_de_confirmed} bevestigd voor DE`);
  console.log(`Te doen:       ${plan.added.length} toevoegen, ${plan.patched.length} bijwerken, ${plan.alreadyConfirmed} al bevestigd`);
  if (samePath) console.log('Let op:        bron en doel zijn hetzelfde bestand; er valt niets te synchroniseren.');
  if (apply && writtenTo) console.log(`Geschreven:    ${writtenTo}${report.backup_path ? ` (backup: ${path.basename(report.backup_path)})` : ''}`);
  if (!apply && plan.changed > 0) console.log('Dit was een dry run. Voeg --apply toe om de productie-store bij te werken.');
  console.log(`Rapport:       ${path.relative(rootDir, OUT_PATH)}`);
}

process.exit(0);
