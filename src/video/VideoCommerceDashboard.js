/**
 * Aggregates the central video commerce data for the protected dashboard,
 * JSON/CSV exports and the release report.
 */

import { resolveAllVideoProducts, findExistingWorkqueueReferences } from './VideoProductResolver.js';
import { generateYouTubeDescriptions } from './YouTubeDescriptionGenerator.js';
import {
  buildVideoCommerceSnapshot,
  loadVideoCommerceSnapshot,
  monitorVideoCommerce
} from './VideoOfferMonitor.js';
import {
  getVideoSnapshotPath,
  getVideoDescriptionStatePath,
  loadDescriptionPublicationState
} from './VideoProfileStore.js';
import {
  buildVideoCommerceAnalytics,
  readVideoCommerceAnalyticsRows
} from '../analytics/VideoCommerceAnalytics.js';

// Persistent path: survives a Render restart/deploy (same disk as the rest of
// the commercial state).
export function defaultVideoCommerceSnapshotPath() {
  return getVideoSnapshotPath();
}

function flattenProducts(resolved) {
  return [...(resolved.primary_products || []), ...(resolved.additional_products || [])];
}

/**
 * Build the dashboard model. All inputs are injectable for tests.
 */
export async function buildVideoCommerceDashboard({
  resolveOffers,
  resolvedVideos: providedResolved = null,
  analyticsRows = null,
  db = null,
  ledgerPath = null,
  snapshotPath = defaultVideoCommerceSnapshotPath(),
  descriptionStatePath = getVideoDescriptionStatePath(),
  publicationState: providedPublicationState = undefined,
  previousSnapshot: providedPrevious = undefined,
  now = new Date()
} = {}) {
  const resolvedVideos = providedResolved || resolveAllVideoProducts(resolveOffers ? { resolveOffers } : {});
  const previousSnapshot = providedPrevious !== undefined
    ? providedPrevious
    : loadVideoCommerceSnapshot(snapshotPath);

  const descriptionsByVideo = {};
  for (const resolved of resolvedVideos) {
    descriptionsByVideo[resolved.video_key] = {
      nl: generateYouTubeDescriptions(resolved, { locale: 'nl' }),
      de: generateYouTubeDescriptions(resolved, { locale: 'de' }),
      combined: generateYouTubeDescriptions(resolved, { locale: 'combined' })
    };
  }

  const publicationState = providedPublicationState !== undefined
    ? providedPublicationState
    : loadDescriptionPublicationState(descriptionStatePath);
  const monitor = monitorVideoCommerce({ resolvedVideos, previousSnapshot, descriptionsByVideo, publicationState });
  const monitorByKey = new Map(monitor.videos.map((entry) => [entry.video_key, entry]));

  const rows = Array.isArray(analyticsRows) ? analyticsRows : await readVideoCommerceAnalyticsRows({ db });
  const analytics = buildVideoCommerceAnalytics({ rows, resolvedVideos, ledgerPath, now });
  const analyticsByKey = new Map(analytics.videos.map((entry) => [entry.video_key, entry]));

  const videos = resolvedVideos.map((resolved) => {
    const products = flattenProducts(resolved).map((product) => {
      const statuses = Object.values(product.markets || {}).map((entry) => entry.offer_status);
      return {
        ...product,
        offer_status: statuses.every((status) => status === 'ACTIVE')
          ? 'ACTIVE'
          : (statuses.some((status) => status === 'ACTIVE') ? 'PARTIAL_COVERAGE' : 'NEEDS_EVIDENCE')
      };
    });
    return {
      video_key: resolved.video_key,
      youtube_id: resolved.youtube_id,
      video: resolved.video,
      resolved: {
        ...resolved,
        primary_products: products.slice(0, 5),
        additional_products: products.slice(5)
      },
      products,
      missing_offers: resolved.missing_offers,
      descriptions: descriptionsByVideo[resolved.video_key],
      monitor: monitorByKey.get(resolved.video_key) || { warnings: [], description_warnings: [], last_checked_at: null },
      analytics: analyticsByKey.get(resolved.video_key) || {
        measured_visits: 0,
        measured_affiliate_clicks: 0,
        measured_video_starts: 0,
        top_products: [],
        confirmed_sales_attributed: 0,
        conversion_attribution: 'NOT_ATTRIBUTABLE',
        linked_products: products.length
      }
    };
  });

  const warningsTotal = videos.reduce((sum, video) =>
    sum + (video.monitor?.warnings?.length || 0) + (video.monitor?.description_warnings?.length || 0), 0);
  const linkedProducts = videos.reduce((sum, video) => sum + video.products.length, 0);
  const activeOffers = (market) => videos.reduce((sum, video) => sum + video.products.reduce((inner, product) =>
    inner + (product.markets?.[market]?.active_offers?.length || 0), 0), 0);

  return {
    schema_version: 1,
    generatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    videos,
    analytics,
    monitor,
    summary: {
      videos_total: videos.length,
      registered_videos: videos.filter((video) => video.video?.registered).length,
      linked_products: linkedProducts,
      products_with_active_offer: videos.reduce((sum, video) => sum + video.products.filter((product) => product.has_active_offer).length, 0),
      active_offers_nl: activeOffers('NL'),
      active_offers_de: activeOffers('DE'),
      missing_offers: videos.reduce((sum, video) => sum + (video.missing_offers?.length || 0), 0),
      warnings_total: warningsTotal
    },
    totals: analytics.totals,
    snapshot: buildVideoCommerceSnapshot(resolvedVideos, {
      generatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
      descriptionsByVideo
    })
  };
}

/**
 * Enrich resolved videos with read-only references to the existing
 * NEEDS_EVIDENCE workqueue. Used by the release script and report.
 */
export function annotateWorkqueueReferences(resolvedVideos, options = {}) {
  return resolvedVideos.map((resolved) => ({
    ...resolved,
    missing_offers: findExistingWorkqueueReferences(resolved, options)
  }));
}
