/**
 * src/affiliate/AffiliateBatchLock.js
 *
 * Phase 109G — one active batch at a time.
 *
 * Two runs against the same persistent store can overwrite each other's accepted
 * offers and corrupt the checkpoint. The lock is a file created with the `wx`
 * flag, which is atomic on every supported platform: only one process can create
 * it. The content names the owner, so a second process can tell a live run from
 * a crashed one and take over only after the TTL.
 *
 * The lock is advisory by design: it protects the batch, never the data. The
 * store keeps its own durability checks, so a stale lock can never hide an offer.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_LOCK_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * @param {string} lockPath
 * @returns {Object|null}
 */
export function readBatchLock(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * @param {Object|null} lock
 * @param {number} [now]
 * @param {number} [ttlMs]
 * @returns {boolean} true when the lock no longer protects a live run
 */
export function isBatchLockStale(lock, now = Date.now(), ttlMs = DEFAULT_LOCK_TTL_MS) {
  if (!lock) return true;
  const acquired = Date.parse(lock.acquired_at || '');
  if (!Number.isFinite(acquired)) return true;
  if (lock.heartbeat_at) {
    const beat = Date.parse(lock.heartbeat_at);
    if (Number.isFinite(beat)) return (now - beat) > ttlMs;
  }
  return (now - acquired) > ttlMs;
}

/**
 * Acquire the batch lock, or explain who holds it.
 *
 * @param {string} lockPath
 * @param {Object} [options]
 * @param {number} [options.ttlMs]
 * @param {number} [options.now]
 * @param {string} [options.pid]
 * @param {string} [options.host]
 * @param {string} [options.owner]
 * @param {string} [options.batch_id]
 * @returns {{ acquired: boolean, lock: Object|null, held_by: Object|null, reason: string|null }}
 */
export function acquireBatchLock(lockPath, options = {}) {
  const now = Number(options.now) || Date.now();
  const ttlMs = Number(options.ttlMs) || DEFAULT_LOCK_TTL_MS;
  const owner = String(options.owner || `pid:${options.pid || process.pid}@${options.host || os.hostname()}`);
  const record = {
    owner,
    pid: options.pid || process.pid,
    host: options.host || os.hostname(),
    batch_id: options.batch_id || null,
    acquired_at: new Date(now).toISOString(),
    heartbeat_at: new Date(now).toISOString(),
    ttl_ms: ttlMs
  };

  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  try {
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n', 'utf8');
    fs.closeSync(fd);
    return { acquired: true, lock: record, held_by: null, reason: null };
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }

  const existing = readBatchLock(lockPath);
  if (!isBatchLockStale(existing, now, ttlMs)) {
    return { acquired: false, lock: null, held_by: existing, reason: 'LOCK_HELD_BY_ACTIVE_BATCH' };
  }

  // Stale lock: take it over, but never silently drop a lock we cannot parse.
  const takeover = { ...record, took_over: existing || null };
  try {
    fs.writeFileSync(lockPath, JSON.stringify(takeover, null, 2) + '\n', 'utf8');
    return { acquired: true, lock: takeover, held_by: null, reason: 'STALE_LOCK_TAKEN_OVER' };
  } catch {
    return { acquired: false, lock: null, held_by: existing, reason: 'LOCK_NOT_ACQUIRABLE' };
  }
}

/**
 * @param {string} lockPath
 * @param {Object} [options]
 * @param {string} [options.owner]
 * @returns {boolean}
 */
export function releaseBatchLock(lockPath, options = {}) {
  const existing = readBatchLock(lockPath);
  if (!existing) return false;
  if (options.owner && existing.owner !== options.owner) return false;
  try {
    fs.unlinkSync(lockPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string} lockPath
 * @param {Object} [options]
 * @param {string} [options.owner]
 * @param {number} [options.now]
 * @returns {boolean}
 */
export function heartbeatBatchLock(lockPath, options = {}) {
  const existing = readBatchLock(lockPath);
  if (!existing) return false;
  if (options.owner && existing.owner !== options.owner) return false;
  const next = { ...existing, heartbeat_at: new Date(Number(options.now) || Date.now()).toISOString() };
  try {
    fs.writeFileSync(lockPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}
