/**
 * Daily in-process monitor for video commerce.
 *
 * Runs inside the existing web service (same pattern as the existing Amazon
 * continuous and eBay daily schedulers). No external worker, no browser and no
 * API call: it only reuses the existing verified-offer stores through
 * resolveAllVideoProducts(). Every run writes a persistent snapshot, updates
 * the monitor state, records exported description hashes and adds missing
 * offers to the existing NEEDS_EVIDENCE workqueue. A day lock + file lock
 * prevent double runners and duplicate work after a restart or deploy.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveAllVideoProducts } from './VideoProductResolver.js';
import { generateYouTubeDescriptions } from './YouTubeDescriptionGenerator.js';
import {
  buildVideoCommerceSnapshot,
  monitorVideoCommerce
} from './VideoOfferMonitor.js';
import {
  getVideoCommerceStorageDir,
  getVideoSnapshotPath,
  getVideoMonitorStatePath,
  getVideoDescriptionStatePath,
  loadVideoMonitorState,
  saveVideoMonitorState,
  loadDescriptionPublicationState,
  saveDescriptionPublicationState
} from './VideoProfileStore.js';
import {
  loadNeedsEvidenceLedger,
  saveNeedsEvidenceLedger,
  upsertCandidate,
  needsEvidenceKey
} from '../affiliate/NeedsEvidenceLedger.js';
import { getNeedsEvidenceLedgerPath } from '../affiliate/AffiliateStoragePaths.js';

export const VIDEO_MONITOR_LOCK_NAME = 'video_monitor.lock';
const LOCK_STALE_MS = 15 * 60 * 1000;
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_CANDIDATE_WORKQUEUE_PATH = path.join(ROOT_DIR, 'data', 'maintenance_accessory_candidates.json');

function loadExistingCandidateWorkqueue(filePath) {
  try {
    const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(doc?.candidates) ? doc.candidates : [];
  } catch {
    return [];
  }
}

function marketFromCandidate(candidate) {
  const raw = String(candidate?.marketplace || '').trim();
  if (/^ebay[._](nl|de)$/i.test(raw)) return raw.toUpperCase().replace('.', '_');
  if (/^amazon\.(nl|de)$/i.test(raw)) return raw.toLowerCase();
  return null;
}

function dayKey(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, filePath);
}

function acquireLock(lockPath, now) {
  try {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started_at: new Date(now).toISOString() }));
    fs.closeSync(fd);
    return true;
  } catch (error) {
    if (error?.code !== 'EEXIST') return false;
    try {
      const stat = fs.statSync(lockPath);
      if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
        fs.unlinkSync(lockPath);
        const fd = fs.openSync(lockPath, 'wx');
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, started_at: new Date(now).toISOString(), stale_recovered: true }));
        fs.closeSync(fd);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }
}

function releaseLock(lockPath) {
  try { fs.unlinkSync(lockPath); } catch { /* lock already gone */ }
}

function descriptionsFor(resolvedVideos) {
  const descriptionsByVideo = {};
  for (const resolved of resolvedVideos) {
    descriptionsByVideo[resolved.video_key] = {
      nl: generateYouTubeDescriptions(resolved, { locale: 'nl' }),
      de: generateYouTubeDescriptions(resolved, { locale: 'de' }),
      combined: generateYouTubeDescriptions(resolved, { locale: 'combined' })
    };
  }
  return descriptionsByVideo;
}

/**
 * Run one monitor cycle. Injectable paths and clock make this testable.
 */
export async function runVideoCommerceMonitorCycle({
  now = new Date(),
  force = false,
  env = process.env,
  resolveAll = resolveAllVideoProducts,
  snapshotPath = env.VIDEO_COMMERCE_SNAPSHOT_PATH || getVideoSnapshotPath(env),
  monitorStatePath = env.VIDEO_COMMERCE_MONITOR_STATE_PATH || getVideoMonitorStatePath(env),
  descriptionStatePath = env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH || getVideoDescriptionStatePath(env),
  ledgerPath = env.NEEDS_EVIDENCE_LEDGER_PATH || getNeedsEvidenceLedgerPath(env),
  candidateWorkqueuePath = env.VIDEO_COMMERCE_CANDIDATE_WORKQUEUE_PATH || DEFAULT_CANDIDATE_WORKQUEUE_PATH,
  lockPath = null,
  logger = console
} = {}) {
  const today = dayKey(now);
  const state = loadVideoMonitorState(monitorStatePath);
  if (!force && state.last_success_day === today) {
    return {
      skipped: true,
      reason: 'ALREADY_RAN_TODAY',
      last_success_at: state.last_run_at || null,
      last_success_day: state.last_success_day
    };
  }

  const resolvedLockPath = lockPath || path.join(getVideoCommerceStorageDir(env), VIDEO_MONITOR_LOCK_NAME);
  if (!acquireLock(resolvedLockPath, now)) {
    return { skipped: true, reason: 'LOCK_HELD_BY_OTHER_RUNNER' };
  }

  try {
    const startedAt = new Date(now).toISOString();
    const resolvedVideos = resolveAll();
    const descriptionsByVideo = descriptionsFor(resolvedVideos);
    let previousSnapshot = null;
    try {
      if (fs.existsSync(snapshotPath)) previousSnapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    } catch {
      previousSnapshot = null;
    }
    const publicationState = loadDescriptionPublicationState(descriptionStatePath);
    const monitor = monitorVideoCommerce({ resolvedVideos, previousSnapshot, descriptionsByVideo, publicationState });

    // 1. Persist snapshot (survives Render restart/deploy because the default
    //    path lives under the existing persistent storage root).
    const snapshot = buildVideoCommerceSnapshot(resolvedVideos, { generatedAt: startedAt, descriptionsByVideo });
    writeJsonAtomic(snapshotPath, snapshot);

    // 2. Record exported hashes without overwriting a manual published hash.
    const nextPublication = loadDescriptionPublicationState(descriptionStatePath);
    for (const [videoKey, descriptions] of Object.entries(descriptionsByVideo)) {
      if (!nextPublication.videos[videoKey]) nextPublication.videos[videoKey] = {};
      for (const locale of ['nl', 'de', 'combined']) {
        const data = descriptions[locale];
        if (!data?.description_hash) continue;
        if (!nextPublication.videos[videoKey][locale]) nextPublication.videos[videoKey][locale] = {};
        const entry = nextPublication.videos[videoKey][locale];
        entry.exported_hash = data.description_hash;
        entry.exported_at = startedAt;
        entry.updated_at = startedAt;
      }
    }
    saveDescriptionPublicationState(nextPublication, descriptionStatePath);

    // 3. Add missing offers to the existing market-oriented NEEDS_EVIDENCE
    //    workqueue. Existing OPEN records with the same marketplace/listing are
    //    reused, and existing records are never overwritten or downgraded.
    const existingCandidates = loadExistingCandidateWorkqueue(candidateWorkqueuePath);
    const ledger = loadNeedsEvidenceLedger(ledgerPath);
    const beforeCount = Object.keys(ledger.items || {}).length;
    let added = 0;
    let reused = 0;
    for (const resolved of resolvedVideos) {
      for (const missing of resolved.missing_offers || []) {
        const candidates = existingCandidates.filter((candidate) => String(candidate.part_number || '').replace(/\D/g, '') === missing.part_number);
        for (const candidate of candidates) {
          const marketplace = marketFromCandidate(candidate);
          if (!marketplace) continue;
          const isEbay = marketplace.startsWith('EBAY_');
          const listingId = isEbay ? String(candidate.item_id || '') : String(candidate.asin || candidate.item_id || '');
          if (!listingId) continue;
          const key = needsEvidenceKey(marketplace, listingId, missing.part_number);
          if (ledger.items?.[key]) {
            reused += 1;
            continue;
          }
          const marketCode = marketplace === 'EBAY_DE' || marketplace === 'amazon.de' ? 'DE' : 'NL';
          const record = {
            key,
            marketplace,
            listing_id: listingId,
            asin: isEbay ? null : listingId,
            part_number: missing.part_number,
            product_id: missing.product_id || null,
            title: missing.product_name || '',
            video_key: resolved.video_key,
            missing_markets: missing.missing_markets || [],
            delivery_market: marketCode,
            marketplace_audience: marketCode,
            status: missing.status,
            blocking_reason: missing.status,
            reason_codes: [missing.status],
            next_evidence_step: candidate.next_evidence_step || missing.next_evidence_step || null,
            source: 'video-commerce-monitor',
            evidence_present: [],
            evidence_missing: ['dated_listing_evidence', 'market_delivery_evidence'],
            model_compatibility: [],
            original_evidence_at: startedAt,
            last_reviewed_at: startedAt,
            review_count: 1,
            raw_item: isEbay ? { item_id: listingId, marketplace, title: missing.product_name || '' } : null,
            recovery: {
              status: 'OPEN',
              attempts: 0,
              last_attempt_at: null,
              last_decision: 'REVIEW',
              recovered_at: null,
              store_key: null,
              note: `Existing ${marketplace} candidate ${listingId} from the market-oriented workqueue; no activation.`
            }
          };
          upsertCandidate(ledger, record);
          added += 1;
        }
      }
    }
    if (added > 0) {
      ledger.stats = { ...(ledger.stats || {}), last_batch: `video-commerce:${today}` };
      saveNeedsEvidenceLedger(ledger, ledgerPath);
    }

    // 4. Persistent monitor state for restart-safe dedupe and dashboard.
    const videosState = Object.fromEntries(monitor.videos.map((entry) => [entry.video_key, {
      last_checked_at: startedAt,
      warnings: entry.warnings.length,
      description_warnings: entry.description_warnings.length,
      description_status: entry.description_status,
      warnings_detail: entry.warnings,
      description_warnings_detail: entry.description_warnings
    }]));
    const nextState = {
      schema_version: 2,
      last_run_at: startedAt,
      last_run_day: today,
      last_success_day: today,
      last_status: 'SUCCESS',
      videos_total: resolvedVideos.length,
      warnings_total: monitor.warnings_total,
      products_total: resolvedVideos.reduce((sum, video) => sum + video.primary_products.length + video.additional_products.length, 0),
      active_offers_nl: resolvedVideos.reduce((sum, video) => sum + video.primary_products.reduce((inner, product) => inner + (product.markets?.NL?.active_offers?.length || 0), 0), 0),
      active_offers_de: resolvedVideos.reduce((sum, video) => sum + video.primary_products.reduce((inner, product) => inner + (product.markets?.DE?.active_offers?.length || 0), 0), 0),
      missing_offers_total: resolvedVideos.reduce((sum, video) => sum + (video.missing_offers?.length || 0), 0),
      ledger_added: added,
      ledger_reused: reused,
      ledger_total_before: beforeCount,
      snapshot_path: snapshotPath,
      videos: videosState
    };
    saveVideoMonitorState(nextState, monitorStatePath);

    try { logger.log?.(`[video-commerce-monitor] ran: videos=${nextState.videos_total} products=${nextState.products_total} warnings=${nextState.warnings_total} ledger_added=${added}`); } catch { /* logger */ }
    return {
      skipped: false,
      ran_at: startedAt,
      day: today,
      videos_total: nextState.videos_total,
      products_total: nextState.products_total,
      active_offers_nl: nextState.active_offers_nl,
      active_offers_de: nextState.active_offers_de,
      missing_offers_total: nextState.missing_offers_total,
      warnings_total: nextState.warnings_total,
      ledger_added: added,
      ledger_reused: reused,
      snapshot_path: snapshotPath,
      monitor_state_path: monitorStatePath,
      monitor
    };
  } catch (error) {
    try {
      const failed = loadVideoMonitorState(monitorStatePath);
      saveVideoMonitorState({
        ...failed,
        last_run_at: new Date(now).toISOString(),
        last_run_day: today,
        last_status: 'FAILED',
        last_error: String(error?.message || error).slice(0, 300)
      }, monitorStatePath);
    } catch { /* best effort */ }
    try { logger.error?.(`[video-commerce-monitor] cycle failed: ${error?.message || error}`); } catch { /* logger */ }
    throw error;
  } finally {
    releaseLock(resolvedLockPath);
  }
}

/**
 * Start the hourly day-check scheduler. It stays off only in tests or when
 * VIDEO_COMMERCE_MONITOR_ENABLED=false. Calling it twice in one process is
 * safe; the second call returns the existing timer.
 */
let activeScheduler = null;
export function startVideoCommerceMonitorScheduler({
  env = process.env,
  intervalSeconds = Math.max(300, Number(env.VIDEO_COMMERCE_MONITOR_INTERVAL_SECONDS) || 3600),
  firstDelaySeconds = Math.max(5, Number(env.VIDEO_COMMERCE_MONITOR_FIRST_DELAY_SECONDS) || 90),
  logger = console
} = {}) {
  if (env.NODE_ENV === 'test' || env.VIDEO_COMMERCE_MONITOR_ENABLED === 'false' || env.VIDEO_COMMERCE_MONITOR_ENABLED === '0') {
    logger.log?.('[video-commerce-monitor] scheduler disabled');
    return null;
  }
  if (activeScheduler) return activeScheduler;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runVideoCommerceMonitorCycle({ env, logger });
    } catch {
      // Logged inside the cycle; the next hourly tick retries the same day.
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalSeconds * 1000);
  timer.unref?.();
  const first = setTimeout(tick, firstDelaySeconds * 1000);
  first.unref?.();
  activeScheduler = { timer, first, tick };
  logger.log?.(`[video-commerce-monitor] scheduler enabled: day-check every ${intervalSeconds}s`);
  return activeScheduler;
}

export function stopVideoCommerceMonitorScheduler() {
  if (!activeScheduler) return;
  clearInterval(activeScheduler.timer);
  clearTimeout(activeScheduler.first);
  activeScheduler = null;
}
