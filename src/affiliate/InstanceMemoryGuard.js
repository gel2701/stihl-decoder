/**
 * src/affiliate/InstanceMemoryGuard.js
 *
 * Phase 109C — Container-wide memory guard for the Render Starter instance.
 *
 * The eBay batch runs as a separate Node process next to the web server on the
 * same 512 MiB instance. Watching only the batch process' own RSS misses the
 * server, page cache-backed buffers and the other processes of the container,
 * so the OOM killer can still terminate production while the batch believes it
 * has plenty of room.
 *
 * This module reads the container memory counter (cgroup v2 `memory.current` /
 * `memory.max`, cgroup v1 `memory.usage_in_bytes` / `memory.limit_in_bytes`)
 * and combines it with the process RSS. The batch stops cleanly once the
 * instance reaches `limit - headroom`, so the web server keeps its working set.
 *
 * Every reader is injectable so the behaviour is deterministic in tests and on
 * hosts without cgroups (local macOS/Windows, CI). Fail-open on unreadable
 * cgroup files: the process RSS budget still applies.
 */

import fs from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';

const BYTES_PER_MB = 1048576;

let resolvedGc;
let gcResolved = false;

/**
 * Runs one full garbage collection when the runtime allows it.
 *
 * Rewriting the ~24 MB eBay store allocates a few MB of short-lived strings per
 * pass. Without an explicit collection V8 lets that heap grow until its own
 * threshold, which on a 512 MiB container is already too late. The batch calls
 * this after each durable checkpoint so repeated store rewrites stay flat.
 * Returns true when a collection actually ran.
 *
 * @returns {boolean}
 */
export function forceGarbageCollection() {
  if (!gcResolved) {
    gcResolved = true;
    try {
      if (typeof global.gc === 'function') {
        resolvedGc = global.gc;
      } else {
        v8.setFlagsFromString('--expose-gc');
        resolvedGc = vm.runInNewContext('gc');
      }
    } catch {
      resolvedGc = null;
    }
  }
  if (typeof resolvedGc !== 'function') return false;
  try {
    resolvedGc();
    return true;
  } catch {
    return false;
  }
}

const CGROUP_V2 = {
  current: '/sys/fs/cgroup/memory.current',
  max: '/sys/fs/cgroup/memory.max'
};

const CGROUP_V1 = {
  current: '/sys/fs/cgroup/memory/memory.usage_in_bytes',
  max: '/sys/fs/cgroup/memory/memory.limit_in_bytes'
};

// cgroup v1 reports an "unlimited" limit as a huge page-aligned number.
const UNLIMITED_BYTES_THRESHOLD = 1e15;

const toMb = bytes => (Number.isFinite(bytes) ? Math.round((bytes / BYTES_PER_MB) * 10) / 10 : null);

function parseBytes(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text || text === 'max') return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value >= UNLIMITED_BYTES_THRESHOLD) return null;
  return value;
}

function defaultReadFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Reads the container memory counter and limit from cgroup v2 or v1.
 * Returns nulls (never throws) when the host exposes no usable cgroup counter.
 *
 * @param {{ readFile?: (path: string) => string|null }} [options]
 * @returns {{ source: 'CGROUP_V2'|'CGROUP_V1'|'UNAVAILABLE', used_bytes: number|null, limit_bytes: number|null }}
 */
export function readContainerMemory({ readFile = defaultReadFile } = {}) {
  const v2Used = parseBytes(readFile(CGROUP_V2.current));
  if (v2Used !== null) {
    return {
      source: 'CGROUP_V2',
      used_bytes: v2Used,
      limit_bytes: parseBytes(readFile(CGROUP_V2.max))
    };
  }
  const v1Used = parseBytes(readFile(CGROUP_V1.current));
  if (v1Used !== null) {
    return {
      source: 'CGROUP_V1',
      used_bytes: v1Used,
      limit_bytes: parseBytes(readFile(CGROUP_V1.max))
    };
  }
  return { source: 'UNAVAILABLE', used_bytes: null, limit_bytes: null };
}

/**
 * Snapshot of the batch process plus the whole container.
 *
 * @param {Object} [options]
 * @param {number} [options.rssBytes]
 * @param {(path: string) => string|null} [options.readFile]
 * @param {number|null} [options.limitMbOverride] render plan limit when cgroups are hidden
 * @returns {{ node_rss_mb: number, instance_used_mb: number|null, instance_limit_mb: number|null, instance_source: string, container_share_pct: number|null }}
 */
export function readInstanceMemory({ rssBytes = process.memoryUsage().rss, readFile, limitMbOverride = null } = {}) {
  const container = readContainerMemory({ readFile });
  const nodeRssMb = toMb(rssBytes) ?? 0;
  const containerUsedMb = toMb(container.used_bytes);
  const containerLimitMb = toMb(container.limit_bytes)
    ?? (limitMbOverride !== null && limitMbOverride !== undefined && Number.isFinite(Number(limitMbOverride)) && Number(limitMbOverride) > 0
      ? Number(limitMbOverride)
      : null);
  const usedMb = containerUsedMb !== null ? containerUsedMb : nodeRssMb;

  return {
    node_rss_mb: nodeRssMb,
    instance_used_mb: usedMb,
    instance_limit_mb: containerLimitMb,
    instance_source: container.source,
    container_share_pct: containerLimitMb && containerLimitMb > 0
      ? Math.round((usedMb / containerLimitMb) * 1000) / 10
      : null
  };
}

/**
 * Decides whether the batch must stop before the instance hits its limit.
 *
 * Two independent budgets apply:
 *  - container: stop when usage reaches `limit - headroom` (default 512 MiB and
 *    96 MiB headroom for the web server);
 *  - process: stop at the configured RSS budget or the allowed extra RSS.
 *
 * @param {Object} [options]
 * @param {number} [options.rssBytes]
 * @param {number} [options.startupRssBytes]
 * @param {number} [options.limitMb]
 * @param {number} [options.headroomMb]
 * @param {number} [options.memoryBudgetMb]
 * @param {number} [options.maxExtraRssMb]
 * @param {(path: string) => string|null} [options.readFile]
 * @returns {{ stop: boolean, reason: string|null, node_rss_mb: number, instance_used_mb: number|null, instance_limit_mb: number|null, instance_source: string, stop_at_mb: number|null, headroom_mb: number, container_share_pct: number|null }}
 */
export function evaluateInstanceMemory({
  rssBytes = process.memoryUsage().rss,
  startupRssBytes = null,
  limitMb = null,
  headroomMb = 96,
  memoryBudgetMb = 220,
  maxExtraRssMb = 150,
  readFile
} = {}) {
  const snapshot = readInstanceMemory({ rssBytes, readFile, limitMbOverride: limitMb });
  const headroom = Math.max(16, Number(headroomMb) || 96);
  const stopAtMb = snapshot.instance_limit_mb !== null ? snapshot.instance_limit_mb - headroom : null;

  const containerStop = stopAtMb !== null && snapshot.instance_used_mb !== null
    && snapshot.instance_used_mb >= stopAtMb;
  const processBudgetStop = snapshot.node_rss_mb >= Number(memoryBudgetMb);
  const extraRssMb = startupRssBytes !== null ? Math.max(0, snapshot.node_rss_mb - (toMb(startupRssBytes) ?? 0)) : 0;
  const extraRssStop = startupRssBytes !== null && extraRssMb >= Number(maxExtraRssMb);

  const stop = containerStop || processBudgetStop || extraRssStop;
  const reason = containerStop
    ? 'CONTAINER_MEMORY_HEADROOM_REACHED'
    : (processBudgetStop ? 'MEMORY_BUDGET' : (extraRssStop ? 'MEMORY_BUDGET' : null));

  return {
    stop,
    reason,
    node_rss_mb: snapshot.node_rss_mb,
    instance_used_mb: snapshot.instance_used_mb,
    instance_limit_mb: snapshot.instance_limit_mb,
    instance_source: snapshot.instance_source,
    container_share_pct: snapshot.container_share_pct,
    stop_at_mb: stopAtMb !== null ? Math.round(stopAtMb * 10) / 10 : null,
    headroom_mb: headroom
  };
}
