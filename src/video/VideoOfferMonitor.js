/**
 * Offer monitoring for video commerce.
 *
 * Compares the current resolved video-product plan with the previous snapshot
 * and the recorded description hashes. It only reports warnings and, when an
 * offer disappears, points at the already verified replacement that the same
 * existing affiliate engine returns. It never removes or activates an offer.
 */

import fs from 'node:fs';
import path from 'node:path';

import {
  getVideoDescriptionStatePath,
  loadDescriptionPublicationState,
  getVideoSnapshotPath
} from './VideoProfileStore.js';

export const VIDEO_COMMERCE_SNAPSHOT_RELATIVE_PATH = path.join('output', 'video-commerce', 'video_commerce_snapshot.json');

export const VIDEO_WARNING_TYPES = Object.freeze({
  OFFER_EXPIRED_OR_REMOVED: 'OFFER_EXPIRED_OR_REMOVED',
  LISTING_REMOVED: 'LISTING_REMOVED',
  NOT_DELIVERABLE: 'NOT_DELIVERABLE',
  MISSING_MARKET_COVERAGE: 'MISSING_MARKET_COVERAGE',
  EVIDENCE_STATUS_CHANGED: 'EVIDENCE_STATUS_CHANGED',
  DESCRIPTION_STALE: 'DESCRIPTION_STALE',
  DESCRIPTION_MISSING_PUBLISHED: 'DESCRIPTION_MISSING_PUBLISHED',
  VIDEO_PUBLICATION_DATE_MISSING: 'VIDEO_PUBLICATION_DATE_MISSING',
  VIDEO_PUBLICATION_DATE_INVALID: 'VIDEO_PUBLICATION_DATE_INVALID',
  VIDEO_OBJECT_METADATA_INVALID: 'VIDEO_OBJECT_METADATA_INVALID'
});

function flattenProducts(resolved) {
  return [...(resolved.primary_products || []), ...(resolved.additional_products || [])];
}

/**
 * Build a compact snapshot of the current plan for later comparison.
 * Description hashes are stored as the last exported version unless a
 * publication state exists.
 */
export function buildVideoCommerceSnapshot(resolvedVideos, { generatedAt = new Date().toISOString(), descriptionsByVideo = {} } = {}) {
  return {
    schema_version: 2,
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
      })),
      descriptions: Object.fromEntries(Object.entries(descriptionsByVideo?.[resolved.video_key] || {}).map(([locale, data]) => [locale, {
        description_hash: data?.description_hash || null,
        title: data?.title || null
      }]))
    }))
  };
}

export function loadVideoCommerceSnapshot(filePath = getVideoSnapshotPath()) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function publishedOrExportedHash(publicationEntry, previousDescription) {
  if (!publicationEntry) {
    return previousDescription?.description_hash || null;
  }
  // A manually published version is the primary truth; without one, the last
  // exported version from the persisted snapshot is the comparison base.
  if (publicationEntry.published_hash) return publicationEntry.published_hash;
  if (publicationEntry.exported_hash) return publicationEntry.exported_hash;
  return previousDescription?.description_hash || null;
}

/**
 * Compare current plan with previous snapshot, persisted description state and
 * the generated descriptions. Returns warnings per video. No side effects.
 */
export function monitorVideoCommerce({
  resolvedVideos = [],
  previousSnapshot = null,
  descriptionsByVideo = {},
  publicationState = null
} = {}) {
  const previousByKey = new Map((previousSnapshot?.videos || []).map((video) => [video.video_key, video]));
  const output = [];

  for (const resolved of resolvedVideos) {
    const warnings = [];
    const previous = previousByKey.get(resolved.video_key);
    const previousProducts = new Map((previous?.products || []).map((product) => [product.part_number, product]));
    const products = flattenProducts(resolved);

    // Publication metadata guard: missing or invalid uploadDate must be
    // visible in the dashboard. The VideoObject is already omitted centrally,
    // while the normal video trigger and modal stay available.
    const videoEntry = resolved.video || {};
    const uploadStatus = videoEntry.upload_date_status;
    const uploadErrors = Array.isArray(videoEntry.video_object_errors) ? videoEntry.video_object_errors : [];
    if (uploadStatus === 'MISSING') {
      warnings.push({
        type: VIDEO_WARNING_TYPES.VIDEO_PUBLICATION_DATE_MISSING,
        severity: 'warning',
        field: 'uploadDate',
        message: 'uploadDate ontbreekt; er wordt geen onvolledig VideoObject gepubliceerd. De gewone videoweergave blijft beschikbaar.'
      });
    } else if (uploadStatus === 'INVALID') {
      warnings.push({
        type: VIDEO_WARNING_TYPES.VIDEO_PUBLICATION_DATE_INVALID,
        severity: 'warning',
        field: 'uploadDate',
        message: `uploadDate is ongeldig (${uploadErrors.filter((error) => error.field === 'uploadDate').map((error) => error.code).join(', ') || 'UPLOAD_DATE_INVALID'}); er wordt geen VideoObject gepubliceerd. De gewone videoweergave blijft beschikbaar.`
      });
    } else if (videoEntry.video_object_valid === false) {
      warnings.push({
        type: VIDEO_WARNING_TYPES.VIDEO_OBJECT_METADATA_INVALID,
        severity: 'warning',
        field: 'videoObject',
        message: `VideoObject-metadata is ongeldig (${uploadErrors.map((error) => error.code).join(', ') || 'VIDEO_OBJECT_INVALID'}); er wordt geen VideoObject gepubliceerd. De gewone videoweergave blijft beschikbaar.`
      });
    }

    for (const product of products) {
      const prior = previousProducts.get(product.part_number);
      for (const market of ['NL', 'DE']) {
        const currentEntry = product.markets?.[market];
        if (!currentEntry) continue;
        const currentOffers = currentEntry.active_offers || [];
        const priorIds = prior?.markets?.[market]?.offer_ids || [];
        const currentIds = currentOffers.map((offer) => offer.offer_id);
        const removedIds = priorIds.filter((id) => !currentIds.includes(id));
        const newIds = currentIds.filter((id) => !priorIds.includes(id));

        // Individual disappeared offers are reported even when another offer of
        // the same product stays active.
        for (const removedId of removedIds) {
          const replacement = newIds[0] || null;
          warnings.push({
            type: VIDEO_WARNING_TYPES.OFFER_EXPIRED_OR_REMOVED,
            severity: 'warning',
            product_id: product.product_id,
            part_number: product.part_number,
            market,
            removed_offer_id: removedId,
            message: replacement
              ? `Aanbieding ${removedId} voor markt ${market} is niet meer actief of verwijderd; de bestaande engine levert vervangende geverifieerde ACTIVE-aanbieding ${replacement}. Bestaande ACTIVE-registers zijn niet gewijzigd.`
              : `Aanbieding ${removedId} voor markt ${market} is niet meer actief of verwijderd; geen vervangende geverifieerde ACTIVE-aanbieding gevonden. Bestaande ACTIVE-registers zijn niet gewijzigd.`,
            replacement_offer_id: replacement,
            replacement_offers: currentOffers.filter((offer) => !priorIds.includes(offer.offer_id)).map((offer) => offer.offer_id),
            replacement_found: Boolean(replacement)
          });
        }

        if (currentOffers.length === 0 && priorIds.length === 0) {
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

    // Detect market coverage changes for products that disappeared from the
    // plan completely (for example because an offer became ineligible).
    for (const [partNumber, prior] of previousProducts.entries()) {
      if (products.some((product) => product.part_number === partNumber)) continue;
      for (const market of ['NL', 'DE']) {
        const priorIds = prior?.markets?.[market]?.offer_ids || [];
        if (priorIds.length > 0) {
          warnings.push({
            type: VIDEO_WARNING_TYPES.OFFER_EXPIRED_OR_REMOVED,
            severity: 'warning',
            product_id: prior.product_id,
            part_number: partNumber,
            market,
            removed_offer_id: priorIds[0],
            message: `Product ${partNumber} is niet meer in het video-plan opgenomen; eerdere aanbieding(en) voor markt ${market} zijn niet langer geselecteerd.`,
            replacement_offer_id: null,
            replacement_offers: [],
            replacement_found: false
          });
        }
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

    // Description staleness: compare the current hash with the last published
    // or exported version. Warnings alone do not make a description stale.
    const descriptions = descriptionsByVideo[resolved.video_key] || {};
    const priorDescriptions = previous?.descriptions || {};
    const publicationForVideo = publicationState?.videos?.[resolved.video_key] || {};
    const descriptionWarnings = [];
    const descriptionStatus = {};
    for (const locale of ['nl', 'de', 'combined']) {
      const current = descriptions[locale];
      if (!current?.description_hash) continue;
      const publicationEntry = publicationForVideo[locale] || null;
      const previousHash = publishedOrExportedHash(publicationEntry, priorDescriptions[locale]);
      if (!previousHash) {
        descriptionStatus[locale] = {
          status: 'DRAFT',
          current_hash: current.description_hash,
          published_hash: null,
          exported_hash: publicationEntry?.exported_hash || null,
          stale: false
        };
        descriptionWarnings.push({
          type: VIDEO_WARNING_TYPES.DESCRIPTION_MISSING_PUBLISHED,
          severity: 'info',
          locale,
          message: `Beschrijving (${locale.toUpperCase()}) is nog niet als gepubliceerd of geëxporteerd vastgelegd.`,
          previous_hash: null,
          current_hash: current.description_hash
        });
        continue;
      }
      const isPublished = Boolean(publicationEntry?.published_hash)
        && publicationEntry.published_hash === current.description_hash;
      const isStale = previousHash !== current.description_hash;
      descriptionStatus[locale] = {
        status: isStale ? 'STALE' : (isPublished ? 'PUBLISHED' : 'EXPORTED_MATCH'),
        current_hash: current.description_hash,
        published_hash: publicationEntry?.published_hash || null,
        exported_hash: publicationEntry?.exported_hash || null,
        published_at: publicationEntry?.published_at || null,
        exported_at: publicationEntry?.exported_at || null,
        stale: isStale
      };
      if (isStale) {
        descriptionWarnings.push({
          type: VIDEO_WARNING_TYPES.DESCRIPTION_STALE,
          severity: 'warning',
          locale,
          message: `Beschrijving (${locale.toUpperCase()}) wijkt af van de laatst ${publicationEntry?.published_hash ? 'gepubliceerde' : 'geëxporteerde'} versie; kopieer de nieuwe tekst en markeer als gepubliceerd.`,
          previous_hash: previousHash,
          current_hash: current.description_hash
        });
      }
    }

    output.push({
      video_key: resolved.video_key,
      youtube_id: resolved.youtube_id,
      warnings,
      description_warnings: descriptionWarnings,
      description_status: descriptionStatus,
      last_checked_at: new Date().toISOString()
    });
  }

  return {
    generated_at: new Date().toISOString(),
    warnings_total: output.reduce((sum, entry) => sum + entry.warnings.length + entry.description_warnings.length, 0),
    videos: output
  };
}

export function defaultPublicationState() {
  return loadDescriptionPublicationState(getVideoDescriptionStatePath());
}
