/**
 * scripts/phase104c_affiliate_coverage.mjs
 *
 * Meet de actuele commerciële dekking per GSC-prioriteitsmodel en per concreet
 * GSC-onderdeelnummer. De actieve set komt uit dezelfde runtime-poort als de
 * site (kill-switch, Two-Gate, marketplacecaps, NL-verzending voor DE), zodat
 * "directe kooplink" hier hetzelfde betekent als op de productiepagina.
 *
 * Dit script activeert niets en versoepelt niets. Het meet en rapporteert:
 * - totaal passende onderdelen per model;
 * - onderdelen met een directe Amazon-link, met een directe eBay-link, met beide;
 * - onderdelen zonder koopmogelijkheid en het dekkingspercentage.
 *
 * Gebruik: node scripts/phase104c_affiliate_coverage.mjs
 *          node scripts/phase104c_affiliate_coverage.mjs --out=reports/phase105_affiliate_coverage.json --phase=105
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { describeModelCoverage, summarizeCoverage } from '../src/affiliate/AffiliateCoverage.js';
import { loadKeywordBaseline, normalizePartNumber, parseModelName } from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outArg = process.argv.find((arg) => arg.startsWith('--out='));
const reportPath = outArg
  ? path.resolve(rootDir, outArg.slice('--out='.length))
  : path.join(rootDir, 'reports', 'phase104c_affiliate_coverage.json');
const phaseArg = process.argv.find((arg) => arg.startsWith('--phase='));
const phaseLabel = phaseArg ? phaseArg.slice('--phase='.length) : '104c';
if (!/^[0-9]{3}[a-z]?$/.test(phaseLabel)) {
  console.error(`ABORT: ongeldige faseaanduiding "${phaseLabel}" (verwacht bijvoorbeeld 104c of 105)`);
  process.exit(1);
}

export const PRIORITY_ORDER = [
  'BG 86', 'BR 600', 'MS 201', 'MS 200', 'MS 210', 'MS 440', 'MS 261',
  'MS 170', 'BR 800', 'FS 90', 'BR 500', 'MS 880', 'MS 362', 'MS 461',
  'FS 80', 'FS 100', 'MS 390', 'MS 250', 'MS 181', 'MS 361'
];

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function normalizeKey(value) {
  return normalizePartNumber(value) || String(value || '').replace(/[^0-9]/g, '');
}

function familyIds(familyName) {
  const parsed = parseModelName(familyName);
  if (!parsed) return [];
  return parsed.prefix ? [`${parsed.prefix.toLowerCase()}_${parsed.number}`] : [parsed.number];
}

/** Actieve Amazon-aanbiedingen via dezelfde poort als de productiepagina's. */
export function resolveActiveAmazonOffers(offers, { activationEnabled = true } = {}) {
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: activationEnabled });
  registry.importRegistry({ offers });
  const parts = new Set();
  for (const offer of offers) {
    const key = normalizeKey(offer.part_number);
    if (key) parts.add(key);
  }
  const active = [];
  for (const part of parts) active.push(...registry.getActiveOffers(part));
  return active;
}

function main() {
  const baseline = loadKeywordBaseline();
  const registry = readJson('data/affiliate/verified_amazon_registry.json');
  const ebay = readJson('data/affiliate/ebay_offers.json');
  const db = new Database(path.join(rootDir, 'data', 'stihl_database.db'), { readonly: true });

  const amazonOffers = Array.isArray(registry.offers) ? registry.offers : [];
  const activationEnabled = process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';
  const amazonActive = resolveActiveAmazonOffers(amazonOffers, { activationEnabled });
  const ebayOffers = Array.isArray(ebay.offers) ? ebay.offers : [];
  const ebayActive = ebayOffers.filter((offer) => offer.status === 'ACTIVE');

  const amazonParts = new Set(amazonActive.map((offer) => normalizeKey(offer.part_number)).filter(Boolean));
  const ebayParts = new Set(ebayActive.map((offer) => normalizeKey(offer.part_number)).filter(Boolean));

  const partsForFamily = (familyName) => {
    const ids = familyIds(familyName);
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return db.prepare(`SELECT DISTINCT part_number FROM model_part_fitments WHERE canonical_model_id IN (${placeholders})`)
      .all(...ids)
      .map((row) => normalizeKey(row.part_number))
      .filter(Boolean);
  };

  const priority = PRIORITY_ORDER.map((model) => describeModelCoverage({
    model,
    parts: partsForFamily(model),
    amazonParts,
    ebayParts
  }));

  const gscPartNumbers = [...new Set((baseline.queries || [])
    .map((query) => query.part_number)
    .filter(Boolean)
    .map(normalizeKey))];

  const gscParts = gscPartNumbers.map((part) => ({
    part_number: part,
    amazon: amazonParts.has(part),
    ebay: ebayParts.has(part),
    any_buy_option: amazonParts.has(part) || ebayParts.has(part),
    model_family: (baseline.queries || []).find((query) => normalizeKey(query.part_number) === part)?.model_family || null
  }));

  const amazonNl = amazonActive.filter((offer) => offer.marketplace === 'amazon.nl').length;
  const amazonDe = amazonActive.filter((offer) => offer.marketplace === 'amazon.de').length;
  const ebayNl = ebayActive.filter((offer) => offer.marketplace === 'EBAY_NL').length;
  const ebayDe = ebayActive.filter((offer) => offer.marketplace === 'EBAY_DE').length;

  const report = {
    schema_version: '1.0.0',
    phase: phaseLabel,
    generated_at: new Date().toISOString(),
    policy: {
      activation: 'Ongewijzigd: Two-Gate, per-marketplace caps, shipping-evidence voor DE, kill-switches en bewijsnormen blijven gelijk.',
      measurement_only: true
    },
    active_set: {
      amazon_records_total: amazonOffers.length,
      amazon_active: amazonActive.length,
      amazon_active_nl: amazonNl,
      amazon_active_de: amazonDe,
      ebay_offers_total: ebayOffers.length,
      ebay_active: ebayActive.length,
      ebay_active_nl: ebayNl,
      ebay_active_de: ebayDe,
      unique_parts_with_any_buy_option: new Set([...amazonParts, ...ebayParts]).size,
      activation_gate_enabled: activationEnabled
    },
    priority_models: priority,
    priority_totals: summarizeCoverage(priority),
    gsc_part_numbers: gscParts,
    gsc_parts_totals: {
      total: gscParts.length,
      with_amazon: gscParts.filter((part) => part.amazon).length,
      with_ebay: gscParts.filter((part) => part.ebay).length,
      with_any: gscParts.filter((part) => part.any_buy_option).length
    }
  };

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  db.close();

  console.log('Phase 104C — affiliate dekking per prioriteitsmodel');
  console.log('====================================================');
  console.log(`Amazon actief : ${report.active_set.amazon_active} (NL ${amazonNl}, DE ${amazonDe})`);
  console.log(`eBay actief   : ${report.active_set.ebay_active} (NL ${ebayNl}, DE ${ebayDe})`);
  console.log(`Unieke onderdelen met koopoptie: ${report.active_set.unique_parts_with_any_buy_option}`);
  for (const entry of priority) {
    console.log(`  ${entry.model.padEnd(7)} onderdelen ${String(entry.parts_total).padStart(4)} · Amazon ${String(entry.parts_with_amazon).padStart(4)} · eBay ${String(entry.parts_with_ebay).padStart(4)} · beide ${String(entry.parts_with_both).padStart(3)} · zonder ${String(entry.parts_without_buy_option).padStart(4)} · ${entry.coverage_percent}%`);
  }
  console.log(`Totaal prioriteit: ${report.priority_totals.coverage_percent}% van ${report.priority_totals.parts_total} onderdelen`);
  console.log(`Rapport        : ${path.relative(rootDir, reportPath)}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main();
}
