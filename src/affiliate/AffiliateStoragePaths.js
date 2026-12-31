/**
 * src/affiliate/AffiliateStoragePaths.js
 *
 * Phase 80.1 — Persistent affiliate storage paths.
 *
 * On Render the affiliate offer store, the evidence registry and Phase 80 batch
 * reports must live on the persistent disk (`/var/data`), otherwise every deploy
 * loses the ACTIVE offers that were just proven.
 *
 * Resolution order (first match wins):
 *   1. AFFILIATE_DATA_DIR          explicit override (tests, local runs)
 *   2. EBAY_OFFER_STORE_PATH / EBAY_EVIDENCE_REGISTRY_PATH / PHASE80_OUTPUT_DIR
 *   3. RENDER_DISK_PATH            Render persistent disk mount
 *   4. /var/data                   when it exists
 *   5. <project>/data              local fallback (non-persistent)
 *
 * Local layout stays unchanged: data/affiliate/ebay_offers.json and
 * output/phase80/.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const projectRoot = path.resolve(__dirname, '..', '..');

/**
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {{ root: string, persistent: boolean, source: string }}
 */
export function resolveStorageRoot(env = process.env, exists = fs.existsSync) {
  const explicit = typeof env.AFFILIATE_DATA_DIR === 'string' ? env.AFFILIATE_DATA_DIR.trim() : '';
  if (explicit) return { root: path.resolve(explicit), persistent: true, source: 'AFFILIATE_DATA_DIR' };

  const renderDisk = typeof env.RENDER_DISK_PATH === 'string' ? env.RENDER_DISK_PATH.trim() : '';
  if (renderDisk) return { root: path.resolve(renderDisk), persistent: true, source: 'RENDER_DISK_PATH' };

  if (exists('/var/data')) return { root: '/var/data', persistent: true, source: '/var/data' };

  return { root: path.join(projectRoot, 'data'), persistent: false, source: 'PROJECT_DATA' };
}

/**
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getAffiliateDataDir(env = process.env, exists = fs.existsSync) {
  return path.join(resolveStorageRoot(env, exists).root, 'affiliate');
}

/**
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getEbayOfferStorePath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.EBAY_OFFER_STORE_PATH === 'string' ? env.EBAY_OFFER_STORE_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'ebay_offers.json');
}

/**
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getEbayEvidenceRegistryPath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.EBAY_EVIDENCE_REGISTRY_PATH === 'string' ? env.EBAY_EVIDENCE_REGISTRY_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'ebay_evidence_registry.json');
}

/**
 * Persistent NL shipping evidence per marketplace + item id.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getEbayShippingEvidencePath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.EBAY_SHIPPING_EVIDENCE_PATH === 'string' ? env.EBAY_SHIPPING_EVIDENCE_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'ebay_shipping_evidence.json');
}

/**
 * Persistent Bol.com affiliate offer store.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getBolOfferStorePath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.BOL_OFFER_STORE_PATH === 'string' ? env.BOL_OFFER_STORE_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'bol_offers.json');
}

/**
 * Persistent NEEDS_EVIDENCE candidate ledger.
 *
 * Wave 8E: candidates that only lack evidence must survive a deploy, so the
 * production path lives next to the offer store on the persistent disk.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getNeedsEvidenceLedgerPath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.NEEDS_EVIDENCE_LEDGER_PATH === 'string' ? env.NEEDS_EVIDENCE_LEDGER_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'needs_evidence_candidates.json');
}

/**
 * Batch reports: <persistent root>/phase80 on Render, output/phase80 locally.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getPhase80OutputDir(env = process.env, exists = fs.existsSync) {
  const override = typeof env.PHASE80_OUTPUT_DIR === 'string' ? env.PHASE80_OUTPUT_DIR.trim() : '';
  if (override) return path.resolve(override);
  const resolved = resolveStorageRoot(env, exists);
  return resolved.persistent ? path.join(resolved.root, 'phase80') : path.join(projectRoot, 'output', 'phase80');
}

/**
 * Phase 109 / 109B batch reports & checkpoints: `<persistent root>/<phase>` on
 * Render (`/var/data/phase109` or `/var/data/phase109b`), `output/<phase>` locally.
 *
 * @param {string} [phaseDirName='phase109']
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getPhase109OutputDir(phaseDirName = 'phase109', env = process.env, exists = fs.existsSync) {
  const safeName = String(phaseDirName || 'phase109').replace(/[^a-z0-9_-]/gi, '');
  const envKey = `${safeName.toUpperCase()}_OUTPUT_DIR`;
  const override = typeof env[envKey] === 'string' ? env[envKey].trim() : '';
  if (override) return path.resolve(override);
  const resolved = resolveStorageRoot(env, exists);
  return resolved.persistent ? path.join(resolved.root, safeName) : path.join(projectRoot, 'output', safeName);
}

/**
 * Phase 113 — persistent Amazon continuous queue and its operator status file.
 * They live next to the other affiliate state so a deploy keeps both the
 * checkpoint and the activation journal.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getAmazonContinuousQueuePath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.AMAZON_CONTINUOUS_QUEUE_PATH === 'string' ? env.AMAZON_CONTINUOUS_QUEUE_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'amazon_continuous_queue.json');
}

/** @param {Object} [env] @param {(p: string) => boolean} [exists] @returns {string} */
export function getAmazonContinuousStatusPath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.AMAZON_CONTINUOUS_STATUS_PATH === 'string' ? env.AMAZON_CONTINUOUS_STATUS_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'amazon_continuous_status.json');
}

/**
 * Phase 113 — activated offers that the runtime must publish without waiting for
 * a new deploy. The file only ever adds Two-Gate-passing ACTIVE offers; the
 * committed registry stays the baseline and is never rewritten.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getAmazonActiveOverlayPath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.AMAZON_ACTIVE_OVERLAY_PATH === 'string' ? env.AMAZON_ACTIVE_OVERLAY_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'amazon_active_overlay.json');
}

/**
 * Wave 9B — Persistent affiliate commission ledger path (Amazon Associates & eBay EPN).
 * Lives on Render's persistent disk (`/var/data/analytics/commission_ledger.json`) when mounted.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getCommissionLedgerPath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.COMMISSION_LEDGER_PATH === 'string' ? env.COMMISSION_LEDGER_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(resolveStorageRoot(env, exists).root, 'analytics', 'commission_ledger.json');
}

/**
 * Wave 10E/10F — Persistent dispatcher state (dispatch attempts, last tick,
 * recovery status). Lives on the persistent disk on Render so a restart keeps
 * the attempt counters and the cooldown.
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {string}
 */
export function getEbayDailyDispatcherStatePath(env = process.env, exists = fs.existsSync) {
  const override = typeof env.EBAY_DAILY_DISPATCHER_STATE_PATH === 'string' ? env.EBAY_DAILY_DISPATCHER_STATE_PATH.trim() : '';
  if (override) return path.resolve(override);
  return path.join(getAffiliateDataDir(env, exists), 'ebay_daily_dispatcher_state.json');
}

/**
 * True when findings survive a deploy (persistent disk configured).
 *
 * @param {Object} [env]
 * @param {(p: string) => boolean} [exists]
 * @returns {boolean}
 */
export function isPersistentStorageConfigured(env = process.env, exists = fs.existsSync) {
  return resolveStorageRoot(env, exists).persistent;
}
