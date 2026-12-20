/**
 * src/affiliate/AffiliateStoreLock.js
 *
 * Phase 108D — one global, atomic lock per persistent affiliate store.
 *
 * The Phase 100 batch lock and the Phase 108C runner lock were keyed by
 * batch id. Two *different* batches could therefore rewrite the same
 * `ebay_offers.json` on the Render persistent disk at the same time:
 * `saveEbayOfferStore` reads → merges → renames, so a concurrent pair can
 * lose the offers one of them just wrote.
 *
 * This lock is keyed by the store path itself (`<store>.lock`) and created
 * atomically with the fully written holder linked into place, so every
 * runner that writes the same persistent store serialises on it, whatever
 * its batch id, and no runner can ever take over a live lock.
 */

import fs from 'node:fs';
import path from 'node:path';

export const STORE_LOCK_ERROR_CODE = 'AFFILIATE_STORE_ALREADY_LOCKED';

// Locks held by this very process, counted per lock path. A nested acquire of
// the same process must not delete the lock its outer runner still needs.
const heldLocks = new Map();

/**
 * @param {string} storePath
 * @returns {string}
 */
export function getAffiliateStoreLockPath(storePath) {
  return `${path.resolve(String(storePath))}.lock`;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function readHolder(lockPath) {
  try {
    return JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch {
    return null;
  }
}

function statOrNull(file) {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

function sameIdentity(left, right) {
  return Boolean(left && right && left.ino === right.ino && left.dev === right.dev);
}

function sleepSync(ms) {
  // Bounded, fully synchronous back-off before a stale-lock decision.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Publishes the complete holder atomically: the payload is written to a
 * private temp file first and only then linked to the lock path. `link`
 * fails with EEXIST instead of overwriting, so no runner can ever observe
 * the lock after creation but before its holder was written.
 */
function publishLock(lockPath, payload) {
  const tmp = `${lockPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  try {
    fs.linkSync(tmp, lockPath);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // best effort cleanup only
    }
  }
}

function makeBusyError(lockPath, holder) {
  const error = new Error(`AFFILIATE_STORE_ALREADY_LOCKED: another runner is writing ${lockPath}`);
  error.code = STORE_LOCK_ERROR_CODE;
  error.exitCode = 5;
  error.lock_path = lockPath;
  error.holder = holder || null;
  return error;
}

function removeLockIfOwned(lockPath, depth) {
  if (depth > 0) return;
  try {
    const holder = readHolder(lockPath);
    if (holder && Number(holder.pid) !== process.pid) return;
    fs.unlinkSync(lockPath);
  } catch {
    // already gone
  }
}

const LOCK_FILE_GRACE_MS = 2000;
const LOCK_READ_RETRIES = 5;
const LOCK_READ_RETRY_MS = 20;

/**
 * Atomically acquires the global store lock.
 *
 * @param {Object} options
 * @param {string} options.storePath persistent offer store being written
 * @param {string} [options.lockPath] defaults to `<storePath>.lock`
 * @param {string} [options.kind] runner label for diagnostics
 * @param {string|null} [options.batchId]
 * @param {boolean} [options.reset] remove a *stale* lock before starting
 * @returns {{ acquired: true, lock_path: string, holder: Object, reentrant: boolean, release: () => void }}
 * @throws {Error} AFFILIATE_STORE_ALREADY_LOCKED when a live runner holds it
 */
export function acquireAffiliateStoreLock(options = {}) {
  if (!options.storePath) throw new Error('[AffiliateStoreLock] storePath is required');
  const storePath = path.resolve(String(options.storePath));
  const lockPath = options.lockPath
    ? path.resolve(String(options.lockPath))
    : getAffiliateStoreLockPath(storePath);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  // No nesting: two runners in one process that write the same store can
  // still interleave their async work, so a second acquire fails closed.
  const held = heldLocks.get(lockPath);
  if (held) throw makeBusyError(lockPath, held.holder);

  const payload = {
    pid: process.pid,
    kind: options.kind || 'AFFILIATE_STORE_RUNNER',
    batch_id: options.batchId || null,
    store_path: storePath,
    started_at: new Date().toISOString()
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    let observed;
    try {
      publishLock(lockPath, payload);
      heldLocks.set(lockPath, { depth: 1, holder: payload });
      return {
        acquired: true,
        lock_path: lockPath,
        holder: payload,
        reentrant: false,
        release: () => releaseAffiliateStoreLock({ lockPath })
      };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      observed = statOrNull(lockPath);
    }

    let holder = readHolder(lockPath);
    // A damaged or momentarily missing holder is NOT treated as stale right
    // away: a live runner may still own that inode.
    for (let retry = 0; holder === null && retry < LOCK_READ_RETRIES; retry++) {
      sleepSync(LOCK_READ_RETRY_MS);
      holder = readHolder(lockPath);
    }

    if (holder !== null) {
      // A lock of this very pid that we do not hold is a leftover of a run
      // that crashed in this process; anything else alive owns the store.
      const alive = Number(holder.pid) !== process.pid
        && isPidAlive(Number(holder.pid));
      if (alive) throw makeBusyError(lockPath, holder);
    } else {
      // Unreadable holder: only a lock older than the grace window is stale.
      const current = statOrNull(lockPath);
      if (!current || !sameIdentity(observed, current)) continue;
      if (Date.now() - current.mtimeMs < LOCK_FILE_GRACE_MS) {
        throw makeBusyError(lockPath, null);
      }
    }

    // Take over only the exact inode that was inspected: a lock replaced
    // meanwhile belongs to another runner and must never be unlinked.
    const beforeUnlink = statOrNull(lockPath);
    if (!sameIdentity(observed, beforeUnlink)) continue;
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // raced with another takeover; the retry decides
    }
  }

  throw makeBusyError(lockPath, readHolder(lockPath));
}

/**
 * Releases one level of the global store lock; the file is removed at depth 0.
 *
 * @param {Object} options
 * @param {string} options.lockPath
 * @returns {boolean} whether the lock file is now released
 */
export function releaseAffiliateStoreLock(options = {}) {
  const lockPath = options.lockPath ? path.resolve(String(options.lockPath)) : null;
  if (!lockPath) return false;
  const held = heldLocks.get(lockPath);
  if (!held) return false;
  held.depth -= 1;
  if (held.depth > 0) return false;
  heldLocks.delete(lockPath);
  removeLockIfOwned(lockPath, 0);
  return true;
}
