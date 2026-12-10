#!/usr/bin/env node
/**
 * scripts/wave8_service_kit_audit.mjs
 *
 * Wave 8 — Service Kit commercial audit.
 *
 * Leest de bestaande Service Kit Intelligence en de bestaande aanbiedings-
 * registries. Maakt per onderhoudsset één feitelijk record met OEM-nummer,
 * Nederlandse benaming, inhoud, machines, revisiebeperkingen, losse onderdelen,
 * officiële bewijsbron en de actuele koopmogelijkheden. Er wordt niets
 * geactiveerd en niets verzonnen.
 *
 * Usage: node scripts/wave8_service_kit_audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import { loadEbayCachedOffers } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import {
  describeServiceKitCoverage,
  summarizeServiceKitCoverage
} from '../src/affiliate/ServiceKitCoverage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave8');
fs.mkdirSync(OUT_DIR, { recursive: true });

const readJson = (rel, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch {
    return fallback;
  }
};

const catalogDoc = readJson('data/parts_catalog.json', { parts: [] });
const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogParts = new Set(catalogList.map(part => PartNormalizer.normalizePartNumber(part.part_number)).filter(Boolean));

const registryDoc = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
const amazonActive = (registryDoc.offers || []).filter(offer => offer && offer.status === 'ACTIVE');
const ebayOffers = loadEbayCachedOffers();

const kits = SERVICE_KITS_REGISTRY?.kits || [];
const coverage = describeServiceKitCoverage(kits, {
  amazonOffers: amazonActive,
  ebayOffers,
  catalogParts
});
const coverageByKit = new Map(coverage.map(entry => [`${entry.kit_number}|${entry.part_number || ''}`, entry]));

const amazonByPart = new Map();
for (const offer of amazonActive) {
  const pn = PartNormalizer.normalizePartNumber(offer.part_number);
  if (!pn) continue;
  if (!amazonByPart.has(pn)) amazonByPart.set(pn, []);
  amazonByPart.get(pn).push(offer);
}

const kitsWithDetails = kits.map((kit) => {
  const pn = PartNormalizer.normalizePartNumber(kit.part_number);
  const entry = coverageByKit.get(`${kit.kit_number || ''}|${pn || ''}`) || null;
  const amazon = pn ? (amazonByPart.get(pn) || []) : [];
  const ebay = pn ? (ebayOffers.get(pn) || []) : [];
  return {
    kit_number: kit.kit_number || null,
    part_number: pn || null,
    part_number_formatted: pn ? PartNormalizer.formatPartNumber(pn) : null,
    dutch_title: kit.title || null,
    in_parts_catalog: Boolean(pn && catalogParts.has(pn)),
    contents: Array.isArray(kit.contents) ? kit.contents : [],
    models: Array.isArray(kit.models) ? kit.models.map(model => model.model_name || model.slug).filter(Boolean) : [],
    variants: Array.isArray(kit.variants) ? kit.variants : [],
    revision_restrictions: Array.isArray(kit.revision_restrictions) ? kit.revision_restrictions : [],
    loose_parts: (Array.isArray(kit.loose_parts) ? kit.loose_parts : []).map(part => ({
      part_number: part.part_number || null,
      part_name: part.part_name || null,
      role: part.role || null,
      in_catalog: Boolean(part.part_number && catalogParts.has(PartNormalizer.normalizePartNumber(part.part_number))),
      has_direct_offer: Boolean(part.has_amazon_offer || part.has_ebay_offer)
    })),
    official_source_url: kit.official_source_url || null,
    official_source_title: kit.official_source_title || null,
    evidence_checked_at: kit.evidence_checked_at || null,
    is_complete_service_kit: kit.is_complete_service_kit !== false,
    buy: {
      state: entry?.state || null,
      has_direct_buy: Boolean(entry?.has_direct_buy),
      marketplaces: entry?.marketplaces || [],
      amazon: amazon.map(offer => ({
        asin: offer.asin || null,
        marketplace: offer.marketplace || 'amazon.nl',
        url: offer.direct_affiliate_url || offer.url || null
      })),
      ebay: ebay.map(offer => ({
        item_id: offer.item_id || null,
        marketplace: offer.marketplace || null,
        title: offer.title || null,
        url: offer.url || offer.affiliate_url || offer.item_url || null
      }))
    }
  };
});

const summary = summarizeServiceKitCoverage(coverage);
const report = {
  schema_version: 'wave8-service-kit-audit-v1',
  generated_at: new Date().toISOString(),
  sources: {
    service_kits_registry: 'src/data/serviceKitsRegistry.js',
    ebay_store: 'data/affiliate/ebay_offers.json',
    amazon_registry: 'data/affiliate/verified_amazon_registry.json',
    parts_catalog: 'data/parts_catalog.json'
  },
  registry_summary: SERVICE_KITS_REGISTRY?.summary || null,
  measured_summary: summary,
  kits: kitsWithDetails
};

const jsonPath = path.join(OUT_DIR, 'WAVE8_SERVICE_KIT_AUDIT.json');
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');

const lines = [];
lines.push('# Wave 8 — Service Kit commercial audit');
lines.push('');
lines.push(`Gemeten op: ${report.generated_at}`);
lines.push('');
lines.push('## Totalen');
lines.push('');
lines.push('| Meting | Waarde |');
lines.push('|---|---:|');
lines.push(`| Onderhoudssets totaal | ${summary.kits_total} |`);
lines.push(`| Met OEM-onderdeelnummer | ${summary.kits_with_part_number} |`);
lines.push(`| In canonieke catalogus | ${summary.kits_in_parts_catalog} |`);
lines.push(`| Met Amazon-aanbieding | ${summary.kits_with_amazon_offer} |`);
lines.push(`| Met eBay-aanbieding | ${summary.kits_with_ebay_offer} |`);
lines.push(`| Direct koopbaar | ${summary.kits_with_direct_buy} |`);
lines.push(`| Zonder directe kooplink | ${summary.kits_without_direct_buy} |`);
lines.push('');
lines.push('## Per onderhoudsset');
lines.push('');
lines.push('| Kit | OEM-nummer | Catalogus | Inhoud | Machines | Amazon | eBay | Koopbaar |');
lines.push('|---:|---|---|---:|---:|---:|---:|---|');
for (const kit of kitsWithDetails) {
  lines.push(`| ${kit.kit_number || '-'} | ${kit.part_number_formatted || '-'} | ${kit.in_parts_catalog ? 'ja' : 'nee'} | ${kit.contents.length} | ${kit.models.length || kit.variants.length} | ${kit.buy.amazon.length} | ${kit.buy.ebay.length} | ${kit.buy.has_direct_buy ? 'ja' : 'nee'} |`);
}
lines.push('');
lines.push('Een set telt alleen als direct koopbaar wanneer er een reeds toegestane directe aanbieding bestaat. Zoekfallbacks tellen niet mee.');
lines.push('');
lines.push('## Aandachtspunten');
lines.push('');
const invalidNumberKits = kitsWithDetails.filter(kit => kit.part_number === null && kit.kit_number);
for (const kit of invalidNumberKits) {
  const raw = (kits.find(item => item.kit_number === kit.kit_number) || {}).part_number || null;
  lines.push(`- Kit ${kit.kit_number}: het geregistreerde nummer (${raw || 'geen'}) is geen canoniek 11-cijferig STIHL-onderdeelnummer en staat niet in de catalogus.`);
}
const withoutContents = kitsWithDetails.filter(kit => kit.contents.length === 0);
for (const kit of withoutContents) {
  lines.push(`- Kit ${kit.kit_number}: geen inhoud vastgelegd in de registry.`);
}
lines.push('');
const mdPath = path.join(OUT_DIR, 'WAVE8_SERVICE_KIT_AUDIT.md');
fs.writeFileSync(mdPath, lines.join('\n'), 'utf8');

console.log(JSON.stringify({ summary, json: path.relative(ROOT, jsonPath), md: path.relative(ROOT, mdPath) }, null, 2));
