/**
 * scripts/de4e_carry_over_evidence.mjs
 *
 * Phase DE-4E — carry an open refresh branch's evidence into the working store.
 *
 * The daily job opens a pull request. Until that pull request is merged, the
 * confirmations it proved exist only on `automation/de-evidence-refresh`. A new
 * run that starts from `main` would force-push over them, so every day's work
 * would be lost except the last.
 *
 * This runner copies the newest German confirmation per listing from the open
 * branch into the store of the current checkout, before the refresh starts.
 * Only the German fields of records that exist on both sides can change; the
 * product match, price, title, affiliate URL and all Dutch facts stay exactly
 * as they are, and no record is added or removed.
 *
 * Usage:
 *   node scripts/de4e_carry_over_evidence.mjs --from=/tmp/open-refresh-store.json
 *   node scripts/de4e_carry_over_evidence.mjs --from=/tmp/open-refresh-store.json --apply
 *
 * Without --from (or with an unreadable file) nothing happens; the run then
 * starts from the store it already has, as before.
 *
 * Exit codes: 0 nothing to do or carried over, 2 the working store is unreadable.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { mergeNewerGermanEvidence } from '../src/affiliate/DeEvidenceRefresh.js';
import { writeStoreAtomically } from './de4c_refresh_de_evidence.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export const DEFAULT_STORE_PATH = path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');

/**
 * @param {string[]} argv
 */
export function parseArgs(argv = []) {
  const args = { apply: false, fromPath: null, storePath: DEFAULT_STORE_PATH };
  for (const raw of argv) {
    if (raw === '--apply') args.apply = true;
    else if (raw === '--dry-run') args.apply = false;
    else if (raw.startsWith('--from=')) args.fromPath = path.resolve(raw.slice('--from='.length));
    else if (raw.startsWith('--store=')) args.storePath = path.resolve(raw.slice('--store='.length));
  }
  return args;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * @param {{ fromPath: string, storePath?: string, apply?: boolean }} options
 * @returns {{ status: string, adopted: number, kept: number, without_proof: number, unknown: number, store_written: boolean, backup_path: string|null }}
 */
export function carryOverEvidence(options = {}) {
  const storePath = options.storePath || DEFAULT_STORE_PATH;
  const result = {
    status: 'NOTHING_TO_CARRY',
    adopted: 0,
    kept: 0,
    without_proof: 0,
    unknown: 0,
    store_written: false,
    backup_path: null
  };

  if (!options.fromPath || !fs.existsSync(options.fromPath)) return result;

  const doc = readJson(storePath);
  if (!doc || !Array.isArray(doc.offers)) {
    throw new Error(`geen geldige offerstore: ${storePath}`);
  }
  const incoming = readJson(options.fromPath);
  if (!incoming || !Array.isArray(incoming.offers)) return result;

  const merged = mergeNewerGermanEvidence(doc.offers, incoming.offers);
  result.adopted = merged.adopted;
  result.kept = merged.kept;
  result.without_proof = merged.without_proof;
  result.unknown = merged.unknown;
  if (merged.adopted === 0) return result;

  result.status = 'CARRIED_OVER';
  if (options.apply === true) {
    const { backupPath } = writeStoreAtomically(storePath, { ...doc, offers: merged.offers });
    result.store_written = true;
    result.backup_path = backupPath;
  }
  return result;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let result;
  try {
    result = carryOverEvidence({ fromPath: args.fromPath, storePath: args.storePath, apply: args.apply });
  } catch (error) {
    console.error(`DE-4E carry-over: ${error.message}`);
    process.exit(2);
  }

  console.log('===============================================================');
  console.log(`DE-4E OVERDRACHT OPENSTAAND VERVERSINGSBEWIJS — ${args.apply ? 'APPLY' : 'DRY_RUN'}`);
  console.log('===============================================================');
  console.log(`Status:        ${result.status}`);
  console.log(`Overgedragen:  ${result.adopted} aanbiedingen met nieuwer bewijs`);
  console.log(`Behouden:      ${result.kept} aanbiedingen waarvan de basis nieuwer of gelijk was`);
  console.log(`Zonder bewijs: ${result.without_proof} aanbiedingen zonder geldige bevestiging`);
  console.log(`Onbekend:      ${result.unknown} aanbiedingen die niet op de openstaande branch staan`);
  if (result.store_written) console.log(`Geschreven:    ${args.storePath}`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
