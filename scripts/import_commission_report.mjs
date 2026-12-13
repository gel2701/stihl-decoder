/**
 * scripts/import_commission_report.mjs
 *
 * Wave 9A — Veilige CLI-import voor officiële Amazon Associates- en eBay EPN-commissierapportages.
 *
 * Voorbeeld:
 *   node scripts/import_commission_report.mjs --provider amazon --file reports/amazon_nl_nov.csv --marketplace amazon.nl
 *   node scripts/import_commission_report.mjs --provider ebay --file reports/epn_de_nov.csv
 */

import fs from 'fs';
import path from 'path';
import { importPartnerCommissionCsv, summarizeCommissionLedger, DEFAULT_COMMISSION_LEDGER_PATH } from '../src/analytics/PartnerRevenueLedger.js';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

const fileArg = getArg('--file');
const providerArg = getArg('--provider');
const marketplaceArg = getArg('--marketplace');
const ledgerArg = getArg('--ledger') || DEFAULT_COMMISSION_LEDGER_PATH;

if (!fileArg || !providerArg) {
  console.error('Gebruik: node scripts/import_commission_report.mjs --provider <amazon|ebay> --file <pad/naar/csv> [--marketplace <amazon.nl|amazon.de|ebay.nl|ebay.de>] [--ledger <pad>]');
  process.exit(1);
}

const resolvedFile = path.resolve(fileArg);
if (!fs.existsSync(resolvedFile)) {
  console.error(`Bestand niet gevonden: ${resolvedFile}`);
  process.exit(1);
}

const csvText = fs.readFileSync(resolvedFile, 'utf8');
const result = importPartnerCommissionCsv({
  provider: providerArg,
  csvText,
  marketplace: marketplaceArg,
  filename: resolvedFile,
  ledgerPath: ledgerArg,
  persist: true
});
const summary = summarizeCommissionLedger({ ledgerPath: ledgerArg });

console.log(JSON.stringify({ import_result: result, ledger_summary: summary }, null, 2));
