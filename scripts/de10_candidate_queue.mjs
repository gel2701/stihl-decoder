#!/usr/bin/env node
/**
 * Phase DE-10 — Amazon.de candidates without a German delivery proof.
 *
 * Read-only. Splits the ACTIVE Amazon.de offers that still miss `ships_to_de`
 * into a priority queue:
 *   FIRST_DE_LINK  - part on a published German page with no German buy link
 *   SECOND_CHANNEL - part on a German page with an eBay.de link only
 *   REMAINING_DE   - every other ACTIVE German offer
 *
 * Writes `data/affiliate/de10_candidates.json`; the browser runner
 * (`scripts/de10_evidence_runner.cjs`) consumes that file. Nothing is activated.
 *
 * Usage: node scripts/de10_candidate_queue.mjs
 */

import fs from 'node:fs';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import { evaluateMarketShipping } from '../src/affiliate/MarketContext.js';

const database = JSON.parse(fs.readFileSync('data/stihl_database.json', 'utf8'));
const registry = JSON.parse(fs.readFileSync('data/affiliate/verified_amazon_registry.json', 'utf8'));
const ebayStore = JSON.parse(fs.readFileSync('data/affiliate/ebay_offers.json', 'utf8'));

const deOffers = registry.offers.filter(o => String(o.marketplace || '').toLowerCase() === 'amazon.de');
const deActive = deOffers.filter(o => o.status === 'ACTIVE');
const withProof = deActive.filter(o => evaluateMarketShipping(o, 'DE').confirmed === true);

const partsWithAmazonDeProof = new Set(withProof.map(o => PartNormalizer.normalizePartNumber(o.part_number)));
const ebayDeParts = new Set((ebayStore.offers || [])
  .filter(o => o && o.status === 'ACTIVE'
    && String(o.marketplace || '').toUpperCase() === 'EBAY_DE'
    && o.ships_to_de === true
    && String(o.shipping_status_de || '') === 'SHIPS_TO_DE_CONFIRMED')
  .map(o => PartNormalizer.normalizePartNumber(o.part_number)));

const published = getDePublishedModels(database);
const pilotParts = new Set();
for (const model of published) {
  const sections = PartCatalogResolver.getSectionsForModel(model.model_name, null, null, database) || [];
  for (const section of sections) {
    for (const part of section.parts || []) {
      const norm = PartNormalizer.normalizePartNumber(part.part_number);
      if (norm) pilotParts.add(norm);
    }
  }
}

const byPart = new Map();
for (const offer of deActive) {
  if (evaluateMarketShipping(offer, 'DE').confirmed === true) continue;
  const part = PartNormalizer.normalizePartNumber(offer.part_number);
  if (!part) continue;
  if (!byPart.has(part)) byPart.set(part, []);
  byPart.get(part).push(offer);
}

const queue = [];
for (const [part, offers] of byPart) {
  const onPilot = pilotParts.has(part);
  const hasAmazonDe = partsWithAmazonDeProof.has(part);
  const hasEbayDe = ebayDeParts.has(part);
  const priority = onPilot && !hasAmazonDe && !hasEbayDe ? 'FIRST_DE_LINK'
    : onPilot && !hasAmazonDe ? 'SECOND_CHANNEL'
      : 'REMAINING_DE';
  for (const offer of offers) {
    queue.push({
      part_number: part,
      asin: String(offer.asin || '').toUpperCase(),
      priority,
      product_title: offer.product_title || null,
      brand: offer.brand || null,
      verification_date: offer.verification_date
    });
  }
}

const order = { FIRST_DE_LINK: 0, SECOND_CHANNEL: 1, REMAINING_DE: 2 };
queue.sort((a, b) => (order[a.priority] - order[b.priority]) || a.part_number.localeCompare(b.part_number));

const counts = queue.reduce((acc, item) => { acc[item.priority] = (acc[item.priority] || 0) + 1; return acc; }, {});
console.log(JSON.stringify({ pilot_models: published.length, pilot_parts: pilotParts.size, active_de: deActive.length, de_with_proof: withProof.length, de_without_proof: deActive.length - withProof.length, queue: queue.length, by_priority: counts, unique_parts: new Set(queue.map(q => q.part_number)).size }, null, 1));

fs.writeFileSync('data/affiliate/de10_candidates.json', JSON.stringify({ phase: 'DE-10', generated_at: new Date().toISOString(), total: queue.length, by_priority: counts, candidates: queue }, null, 2) + '\n');
