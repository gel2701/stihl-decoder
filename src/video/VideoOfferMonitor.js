/**
 * Offer monitoring for video commerce.
 *
 * Compares the current resolved video-product plan with the previous snapshot
 * and the existing description hashes. It only reports warnings and, when an
 * offer disappears, points at the already verified replacement that the same
 * existing affiliate engine returns. It never removes or activates an offer.
 */

import fs from 'node:fs';
import path from 'node:path';

export const VIDEO_COMMERCE_SNAPSHOT_RELATIVE_PATH = path.join('output', 'video-commerce', 'video_commerce_snapshot.json');

export const VIDEO_WARNING_TYPES = Object.freeze({
  OFFER_EXPIRED_OR_REMOVED: 'OFFER_EXPIRED_OR_REMOVED',
  LISTING_REMOVED: 'LISTING_REMOVED',
  NOT_DELIVERABLE: 'NOT_DELIVERABLE',
  MISSING_MARKET_COVERAGE: 'MISSING_MARKET_COVERAGE',
  EVIDENCE_STATUS_CHANGED: 'EVIDENCE_STATUS_CHANGED',
  DESCRIPTION_STALE: 'DESCRIPTION_STALE'
});

function flattenProducts(resolved) {
  return [...(resolved.primary_products || []), ...(resolved.additional_products || [])];
}

function offersByMarket(product) {
  const map = {};
  for (const market of ['NL', 'DE']) {
    map[market] = product.markets?.[market]?.active_offers || [];
  }
  return map;
}

/**
 * Build a compact snapshot of the current plan for later comparison.
 */
export function buildVideoCommerceSnapshot(resolvedVideos, { generatedAt = new Date().toISOString() } = {}) {
  return {
    schema_version: 1,
    generated_at: generatedAt,
    videos: (resolvedVideos || []).map((resolved) => ({
      video_key: resolved.video_key,
      youtube_id: resolved.youtube_id,
      products: flattenProducts(resolved).map((product) => ({
        product_id: product.product_id,
        part_number: product.part_number,
        offer_status: product.offer_status || null,
        markets: Object.fromEntries(Object.entries(product.markets || {}).map(([market, entry]) => [market, {
          offer_status: entry.offer_status,
          verification_status: entry.verification_status,
          blocked_reason: entry.blocked_reason,
          offer_ids: (entry.active_offers || []).map((offer) => offer.offer_id)
        }]))
      })),
      missing_offers: (resolved.missing_offers || []).map((missing) => ({
        part_number: missing.part_number,
        status: missing.status,
        missing_markets: missing.missing_markets
      }))
    }))
  };
}

export function loadVideoCommerceSnapshot(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Compare current plan with previous snapshot and generated description hashes.
 * Returns warnings per video. No side effects.
 */
export function monitorVideoCommerce({
  resolvedVideos = [],
  previousSnapshot = null,
  descriptionsByVideo = {}
} = {}) {
  const previousByKey = new Map((previousSnapshot?.videos || []).map((video) => [video.video_key, video]));
  const output = [];

  for (const resolved of resolvedVideos) {
    const warnings = [];
    const previous = previousByKey.get(resolved.video_key);
    const previousProducts = new Map((previous?.products || []).map((product) => [product.part_number, product]));
    const products = flattenProducts(resolved);

    for (const product of products) {
      const prior = previousProducts.get(product.part_number);
      for (const market of ['NL', 'DE']) {
        const currentEntry = product.markets?.[market];
        if (!currentEntry) continue;
        const currentOffers = currentEntry.active_offers || [];
        const priorIds = prior?.markets?.[market]?.offer_ids || [];
        if (currentOffers.length === 0) {
          if (prior && priorIds.length > 0) {
            warnings.push({
              type: VIDEO_WARNING_TYPES.OFFER_EXPIRED_OR_REMOVED,
              severity: 'warning',
              product_id: product.product_id,
              part_number: product.part_number,
              market,
              message: `Aanbieding voor markt ${market} is niet meer actief of verwijderd (${priorIds.length} eerdere aanbieding(en)); bestaande ACTIVE-registers zijn niet gewijzigd.`,
              replacement_offer_id: null,
              replacement_found: false
            });
          } else {
            warnings.push({
              type: VIDEO_WARNING_TYPES.MISSING_MARKET_COVERAGE,
              severity: 'info',
              product_id: product.product_id,
              part_number: product.part_number,
              market,
              message: `Geen actieve, geverifieerde kooplink voor markt ${market}.`,
              replacement_found: false
            });
          }
          continue;
        }
        const currentIds = currentOffers.map((offer) => offer.offer_id);
        if (prior && priorIds.length > 0 && !priorIds.some((id) => currentIds.includes(id))) {
          warnings.push({
            type: VIDEO_WARNING_TYPES.OFFER_EXPIRED_OR_REMOVED,
            severity: 'warning',
            product_id: product.product_id,
            part_number: product.part_number,
            market,
            message: `Eerdere aanbieding is vervangen door een andere geverifieerde ACTIVE-aanbieding (${currentIds[0]}).`,
            replacement_offer_id: currentIds[0],
            replacement_found: true
          });
        }
        const priorStatus = prior?.markets?.[market]?.verification_status;
        if (priorStatus && priorStatus !== currentEntry.verification_status) {
          warnings.push({
            type: VIDEO_WARNING_TYPES.EVIDENCE_STATUS_CHANGED,
            severity: 'warning',
            product_id: product.product_id,
            part_number: product.part_number,
            market,
            message: `Bewijsstatus gewijzigd van ${priorStatus} naar ${currentEntry.verification_status}.`,
            replacement_found: false
          });
        }
      }
      if (prior && prior.offer_status !== product.offer_status) {
        warnings.push({
          type: VIDEO_WARNING_TYPES.EVIDENCE_STATUS_CHANGED,
          severity: 'warning',
          product_id: product.product_id,
          part_number: product.part_number,
          market: null,
          message: `Aanbodstatus gewijzigd van ${prior.offer_status} naar ${product.offer_status}.`,
          replacement_found: false
        });
      }
    }

    for (const missing of resolved.missing_offers || []) {
      warnings.push({
        type: VIDEO_WARNING_TYPES.MISSING_MARKET_COVERAGE,
        severity: missing.status === 'NEEDS_EVIDENCE' ? 'warning' : 'info',
        product_id: missing.product_id,
        part_number: missing.part_number,
        market: (missing.missing_markets || []).join(','),
        message: `${missing.product_name}: ${missing.status} voor markt ${(missing.missing_markets || []).join('/') || 'onbekend'}.`,
        replacement_found: false
      });
    }

    const descriptions = descriptionsByVideo[resolved.video_key] || {};
    const descriptionWarnings = [];
    if (previous) {
      // Any warning makes the earlier description stale until it is copied again.
      if (warnings.length > 0) {
        descriptionWarnings.push({
          type: VIDEO_WARNING_TYPES.DESCRIPTION_STALE,
          severity: 'warning',
          message: 'Beschrijving bijwerken: aanbiedingen of marktdekking zijn gewijzigd sinds de vorige controle.',
          previous_hash: previous.description_hash || null,
          current_hash: descriptions?.nl?.description_hash || null
        });
      }
    }

    output.push({
      video_key: resolved.video_key,
      youtube_id: resolved.youtube_id,
      warnings,
      description_warnings: descriptionWarnings,
      last_checked_at: new Date().toISOString()
    });
  }

  return {
    generated_at: new Date().toISOString(),
    warnings_total: output.reduce((sum, entry) => sum + entry.warnings.length + entry.description_warnings.length, 0),
    videos: output
  };
}
