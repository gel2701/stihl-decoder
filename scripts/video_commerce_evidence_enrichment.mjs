#!/usr/bin/env node
/**
 * Video-commerce evidence enrichment report.
 *
 * Reuses ONLY existing recorded evidence: the verified Amazon/eBay offer
 * registers through the existing resolver, the maintenance accessory
 * candidates workqueue and the double-gated offer gate. No live marketplace
 * API call, no activation, no offer-store write. Products without a proven
 * active offer stay NEEDS_EVIDENCE. Writes output/video-commerce/evidence_enrichment.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveAllVideoProducts } from '../src/video/VideoProductResolver.js';
import { VIDEO_COMMERCE_VERIFIED_ON } from '../src/video/VideoCommerceRegistry.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const candidatesPath = path.join(rootDir, 'data', 'maintenance_accessory_candidates.json');
const outPath = path.join(rootDir, 'output', 'video-commerce', 'evidence_enrichment.json');

function readJson(filePath, fallback) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

const resolvedVideos = resolveAllVideoProducts();
const candidateDoc = readJson(candidatesPath, { candidates: [], discovery_queue: [] });

const seen = new Map();
for (const resolved of resolvedVideos) {
  for (const product of [...resolved.primary_products, ...resolved.additional_products]) {
    if (!seen.has(product.part_number)) {
      seen.set(product.part_number, {
        part_number: product.part_number,
        product_id: product.product_id,
        name: product.name,
        videos: [],
        markets: {},
        evidence_status: 'NEEDS_EVIDENCE',
        candidate_evidence: [],
        next_evidence_step: null
      });
    }
    const row = seen.get(product.part_number);
    row.videos.push(resolved.video_key);
    for (const market of ['NL', 'DE']) {
      const entry = product.markets?.[market];
      if (!entry) continue;
      row.markets[market] = {
        offer_status: entry.offer_status,
        verification_status: entry.verification_status,
        blocked_reason: entry.blocked_reason || null,
        active_offers: (entry.active_offers || []).map((offer) => ({
          offer_id: offer.offer_id,
          provider: offer.provider,
          marketplace: offer.marketplace,
          offer_type: offer.offer_type,
          url: offer.url,
          source: 'existing verified offer registry (reused through getPartAffiliateOffers)'
        })),
        active_by_marketplace: (entry.active_offers || []).reduce((acc, offer) => {
          const key = String(offer.marketplace || 'unknown');
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {})
      };
    }
    row.evidence_status = Object.values(row.markets).every((entry) => entry.offer_status === 'ACTIVE')
      ? 'ACTIVE_ALL_MARKETS'
      : (Object.values(row.markets).some((entry) => entry.offer_status === 'ACTIVE') ? 'PARTIAL_MARKET_COVERAGE' : 'NEEDS_EVIDENCE');
    const missing = resolved.missing_offers.find((item) => item.part_number === product.part_number);
    if (missing) row.next_evidence_step = missing.next_evidence_step;
  }
}

for (const row of seen.values()) {
  row.candidate_evidence = (candidateDoc.candidates || [])
    .filter((candidate) => String(candidate.part_number || '').replace(/\D/g, '') === row.part_number)
    .map((candidate) => ({
      marketplace: candidate.marketplace,
      item_id: candidate.item_id || null,
      asin: candidate.asin || null,
      status: candidate.status,
      delivery_nl: candidate.delivery_nl || null,
      delivery_de: candidate.delivery_de || null,
      next_evidence_step: candidate.next_evidence_step || null,
      supplemental_evidence_present: Boolean(candidate.supplemental_evidence),
      note: 'Existing candidate workqueue row reused; no activation and no live API call.'
    }));
  row.discovery_queue = (candidateDoc.discovery_queue || [])
    .filter((item) => String(item.part_number || '').replace(/\D/g, '') === row.part_number && item.status === 'NEEDS_EVIDENCE')
    .map((item) => ({ marketplace: item.marketplace, delivery_market: item.delivery_market, status: item.status }));
}

const products = [...seen.values()].sort((a, b) => a.part_number.localeCompare(b.part_number));
const summary = {
  products_total: products.length,
  products_with_both_markets_active: products.filter((row) => row.evidence_status === 'ACTIVE_ALL_MARKETS').length,
  products_partial_market_coverage: products.filter((row) => row.evidence_status === 'PARTIAL_MARKET_COVERAGE').length,
  products_needs_evidence: products.filter((row) => row.evidence_status === 'NEEDS_EVIDENCE').length,
  active_offers_by_marketplace: products.reduce((acc, row) => {
    for (const entry of Object.values(row.markets)) {
      for (const [marketplace, count] of Object.entries(entry.active_by_marketplace || {})) {
        acc[marketplace] = (acc[marketplace] || 0) + count;
      }
    }
    return acc;
  }, {}),
  new_active_offers_created: 0,
  activation_policy: 'Existing verified offers are reused; no new ACTIVE offer is created. Missing products remain NEEDS_EVIDENCE until all existing Two-Gate, owner authorization, market delivery and release conditions pass.',
  live_marketplace_api_calls: 0
};

const doc = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  verification_date: VIDEO_COMMERCE_VERIFIED_ON,
  source: 'existing verified offer registries, parts catalog, maintenance candidate workqueue and double-gated resolver',
  summary,
  products
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`);
console.log(JSON.stringify({ out: outPath, summary }, null, 2));
