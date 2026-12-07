/**
 * scripts/de3_pilot_de_coverage.mjs
 *
 * Phase DE-3 — read-only coverage of the 24 German pilot models.
 *
 * It answers one question: which documented pilot parts still have no direct
 * German purchase link? Those parts are the only ones that may be attempted
 * again; the already proven German offers are not re-checked here.
 *
 * Output: data/affiliate/de3_pilot_de_coverage.json
 *
 * Usage: node scripts/de3_pilot_de_coverage.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getSafeModelSlug } from '../src/publicationRules.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de3_pilot_de_coverage.json');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const database = readJson('data/stihl_database.json');
const ebayStore = readJson('data/affiliate/ebay_offers.json');

const deDirectParts = new Set(
  (ebayStore.offers || [])
    .filter(offer => offer.is_direct !== false && offer.ships_to_de === true)
    .map(offer => String(offer.part_number || '').replace(/[^0-9]/g, ''))
    .filter(Boolean)
);

const models = getDePublishedModels(database);
const perModel = [];
const missingParts = new Map();
const allPilotParts = new Set();

for (const model of models) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const parts = sections.flatMap(section => Array.isArray(section.parts) ? section.parts : []);
  const unique = new Map();
  for (const part of parts) {
    const number = String(part.part_number || '').replace(/[^0-9]/g, '');
    if (!number || unique.has(number)) continue;
    unique.set(number, part);
  }
  const withDeLink = [...unique.keys()].filter(number => deDirectParts.has(number));
  const withoutDeLink = [...unique.keys()].filter(number => !deDirectParts.has(number));

  for (const number of unique.keys()) allPilotParts.add(number);

  for (const number of withoutDeLink) {
    const part = unique.get(number);
    if (!missingParts.has(number)) {
      missingParts.set(number, {
        part_number: number,
        part_name: part.part_name || null,
        models: []
      });
    }
    missingParts.get(number).models.push(model.model_name);
  }

  perModel.push({
    model: model.model_name,
    slug: getSafeModelSlug(model),
    documented_parts: unique.size,
    parts_with_direct_de_link: withDeLink.length,
    parts_without_direct_de_link: withoutDeLink.length,
    coverage_percent: unique.size === 0 ? 0 : Math.round((withDeLink.length / unique.size) * 1000) / 10
  });
}

const missingList = [...missingParts.values()].sort((a, b) => b.models.length - a.models.length);

// Only parts that still have no German link are checked against the live offer
// resolver, so no already confirmed German offer is re-evaluated.
const priority = [];
for (const entry of missingList.slice(0, 40)) {
  const resolved = getPartAffiliateOffers(entry.part_number, entry.part_name || '');
  const direct = Array.isArray(resolved?.direct_offers) ? resolved.direct_offers : [];
  const hasGermanDirect = direct.some(offer => String(offer.marketplace || '').toLowerCase() === 'ebay.de' && offer.ships_to_de === true);
  priority.push({
    ...entry,
    runtime_direct_offers: direct.length,
    runtime_german_direct: hasGermanDirect
  });
}

const pendingEbay = (ebayStore.offers || []).filter(offer => offer.ships_to_de !== true);
const pendingWithAttempts = pendingEbay.filter(offer => offer.de_activation && Number(offer.de_activation.attempts) > 0);
const attemptedParts = new Set(pendingWithAttempts.map(offer => String(offer.part_number || '').replace(/[^0-9]/g, '')));

const totals = {
  pilot_models: models.length,
  pilot_parts: allPilotParts.size,
  pilot_parts_with_de_link: [...allPilotParts].filter(number => deDirectParts.has(number)).length,
  pilot_parts_without_de_link: missingParts.size,
  pending_ebay_offers: pendingEbay.length,
  pending_ebay_offers_with_attempts: pendingWithAttempts.length,
  pending_ebay_parts_with_attempts: attemptedParts.size
};

const report = {
  phase: 'DE-3',
  generated_at: new Date().toISOString(),
  read_only: true,
  totals,
  per_model: perModel,
  missing_parts_sample: missingList.slice(0, 100),
  priority_sample: priority,
  policy: {
    recheck_candidates: 'Alleen onderdelen zonder Duitse kooplink; de 2.031 bewezen Duitse eBay-aanbiedingen worden niet opnieuw gecontroleerd.',
    cooldown: 'Een reeds uitgeputte eBay-kandidaat wordt pas opnieuw benaderd nadat de bestaande cooldown is verstreken en er een nieuwe querystrategie of een GTIN-update is.',
    amazon: 'Amazon.de loopt onafhankelijk van eBay; ontbrekende Creators API-referenties blokkeren de eBay-dekking niet.'
  }
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('DE-3 pilot coverage');
console.log('===================');
console.log(`Pilotmodellen: ${totals.pilot_models}`);
console.log(`Pilotonderdelen: ${totals.pilot_parts}`);
console.log(`Met directe DE-link: ${totals.pilot_parts_with_de_link}`);
console.log(`Zonder directe DE-link: ${totals.pilot_parts_without_de_link}`);
console.log(`Openstaande eBay-kandidaten: ${totals.pending_ebay_offers} (${totals.pending_ebay_parts_with_attempts} onderdelen met pogingen)`);
console.log(`Rapport: ${path.relative(rootDir, OUT_PATH)}`);
