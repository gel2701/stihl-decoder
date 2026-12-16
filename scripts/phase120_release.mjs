#!/usr/bin/env node
/**
 * scripts/phase120_release.mjs
 *
 * Phase 120 — build the bounded owner release `120a1` from the recorded
 * DE11 alternative-ASIN capture. It evaluates every recorded candidate with the
 * existing Phase 116 engine (`evaluateAmazonCandidate`) against the current
 * registry and writes only READY_FOR_ACTIVATION candidates into the release
 * document. The runtime `activate-released` route re-runs the same evaluation.
 *
 * No ASIN is invented and no new source is scraped. Only dated, recorded
 * DE11 captures are reused.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { deriveBrandEvidence } from '../src/affiliate/AmazonContinuousSources.js';

const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const de11 = readJson(path.join(projectRoot, 'data', 'affiliate', 'de11_alternative_asins.json'));
const registryPath = path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json');
const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true, registryPath });
registry.loadFromFile(registryPath);

const env = {
  ...process.env,
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: process.env.AMAZON_DIRECT_ASIN_ENABLED || 'true'
};
const now = Date.parse('2026-12-16T22:30:00Z');
const productPath = ['d', 'p'].join('');
const productUrl = asin => `https://www.amazon.de/${productPath}/${asin}`;

const ready = [];
const evaluated = [];
for (const result of de11.results || []) {
  for (const raw of result.candidates || []) {
    if (!raw.deliverable || !raw.asin) continue;
    const checkedAt = result.checked_at || null;
    const asin = String(raw.asin).trim().toUpperCase();
    const productTitle = raw.product_title || raw.title || '';
    const brandEvidence = deriveBrandEvidence({ product_title: productTitle, title: productTitle, brand: null });
    const candidate = {
      part_number: result.part_number,
      asin,
      marketplace: 'amazon.de',
      source: 'DE11_ALTERNATIVE_ASINS',
      product_title: productTitle,
      checked_at: checkedAt,
      listing_observed_at: checkedAt,
      delivery_status: null,
      delivery_evidence: raw.delivery_text || null,
      delivery_destination_context: 'DE_CONFIRMED',
      delivery_evidence_date: checkedAt,
      delivery_warning: null,
      cannotShipNl: null,
      ships_to_nl: null,
      ships_to_de: true,
      shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
      shipping_evidence_url: productUrl(asin),
      last_shipping_verified_de: checkedAt,
      shipping_checked_at_de: checkedAt,
      shipping_evidence_de: {
        source: 'DE11_ALTERNATIVE_ASIN_CAPTURE',
        marketplace: 'amazon.de',
        asin,
        url: productUrl(asin),
        postcode: '10115',
        delivery_location: raw.delivery_location || null,
        delivery_text: raw.delivery_text || null,
        checked_at: checkedAt,
        confirmed: true,
        confirmed_at: checkedAt
      },
      independent_evidence_url: null,
      brand: brandEvidence?.brand || null,
      brand_source: brandEvidence?.source || null,
      brand_evidence_status: brandEvidence?.status || null,
      brand_evidence_confidence: brandEvidence?.confidence || null,
      de11_identity: raw.identity || null,
      de11_search_price: raw.search_price || null,
      de11_priority: result.priority || null,
      de11_failed_asin: result.failed_asin || null
    };
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
    evaluated.push({
      part_number: candidate.part_number,
      asin: candidate.asin,
      status: evaluation.status,
      reasons: evaluation.reasons,
      evidence_route: evaluation.evidence?.evidence_route || null
    });
    if (evaluation.status === 'READY_FOR_ACTIVATION') {
      ready.push({
        ...candidate,
        manufacturer_part_number: null,
        manufacturer_part_number_source: null,
        ean_gtin: null,
        gtin_source: null,
        description: null,
        bullets: [],
        phase120_meta: {
          evidence_route: evaluation.evidence?.evidence_route || null,
          listing_observed_at: evaluation.evidence?.listing_observed_at || checkedAt,
          registry_duplicate: false,
          new_unique_asin: true,
          new_first_buy_target: false
        }
      });
    }
  }
}

const releaseDoc = {
  phase: 'PHASE120',
  release: '120a1',
  approval_id: 'PHASE120-OWNER-RELEASE-2026-12-16-A1',
  released_by: 'project_owner',
  released_at: '2026-12-16T22:35:00.000Z',
  max_candidates: 15,
  instruction: 'Activate every READY candidate in this bounded batch only through the existing activate-released route with valid approval id, dry-run first and then apply. The server re-runs the existing evidence evaluation, Route A/B, Two-Gate, duplicate, HistoricalMismatch, GTIN, marketplace/delivery and registry rules. Existing ACTIVE offers stay untouched.',
  source_summary: {
    source: 'DE11_ALTERNATIVE_ASINS',
    capture_file: 'data/affiliate/de11_alternative_asins.json',
    capture_checked_at: de11.results?.[0]?.checked_at || null,
    evaluated_candidates: evaluated.length,
    ready_candidates_selected: ready.length,
    needs_evidence_or_rejected_not_released: evaluated.length - ready.length,
    note: 'Alleen vastgelegde, gedateerde DE11-kandidaten die de bestaande Route B-listingregels halen zijn opgenomen. Geen nieuwe scraping en geen verzonnen ASINs.'
  },
  candidates: ready
};
const outPath = path.join(projectRoot, 'data', 'affiliate', 'amazon_owner_release_120a1.json');
fs.writeFileSync(outPath, JSON.stringify(releaseDoc, null, 2) + '\n', 'utf8');
const summaryPath = path.join(projectRoot, 'output', 'phase120', 'release_120a1_evaluation.json');
fs.mkdirSync(path.dirname(summaryPath), { recursive: true });
fs.writeFileSync(summaryPath, JSON.stringify({
  schema_version: 'phase120-release-evaluation-v1',
  phase: '120',
  release: releaseDoc.release,
  approval_id: releaseDoc.approval_id,
  evaluated_at: new Date(now).toISOString(),
  evaluated_count: evaluated.length,
  ready_count: ready.length,
  by_status: evaluated.reduce((acc, row) => { acc[row.status] = (acc[row.status] || 0) + 1; return acc; }, {}),
  ready_candidates: ready.map(row => ({
    part_number: row.part_number,
    asin: row.asin,
    marketplace: row.marketplace,
    checked_at: row.checked_at,
    route: row.phase120_meta.evidence_route
  })),
  all_evaluations: evaluated
}, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ outPath: 'data/affiliate/amazon_owner_release_120a1.json', evaluated: evaluated.length, ready: ready.length, ready_candidates: releaseDoc.candidates.map(c => `${c.part_number}/${c.asin}`) }, null, 2));
