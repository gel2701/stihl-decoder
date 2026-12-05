/**
 * src/affiliate/ContainerMemoryGuard.js
 *
 * Phase 108D — container-wide memory safety for live affiliate runners.
 *
 * Phase 107C guarded a batch process with `process.memoryUsage().rss` against a
 * 400 MiB budget. That number only covers the batch process: the production
 * web server keeps running inside the same 512 MiB Render Starter container and
 * the normal container usage already measured ~348 MiB. A batch at 400 MiB RSS
 * next to that server therefore exceeds the container limit and is OOM-killed
 * (confirmed: 2026-12-04T21:39:54.898311Z).
 *
 * This module reads the *container* limit and usage instead:
 *   - cgroup v2: memory.max / memory.current / memory.events
 *   - cgroup v1: memory.limit_in_bytes / memory.usage_in_bytes
 *   - process RSS only as a diagnostic / fallback signal
 *
 * A check is allowed when enough capacity remains for the production web
 * server plus temporary peaks (`reserveMb`) and the minimum the runner needs
 * (`minAvailableMb`). When it is not, callers persist progress and stop
 * controlled with status CONTAINER_MEMORY_BUDGET.
 */

import fs from 'node:fs';
import path from 'node:path';

export const MEMORY_GUARD_STATUS = Object.freeze({
  OK: 'OK',
  CONTAINER_MEMORY_BUDGET: 'CONTAINER_MEMORY_BUDGET'
});

export const CONTAINER_MEMORY_SOURCES = Object.freeze({
  CGROUP_V2: 'CGROUP_V2',
  CGROUP_V1: 'CGROUP_V1',
  PROCESS_RSS: 'PROCESS_RSS'
});

const MB = 1048576;

// cgroup v1 reports an almost unlimited value (LONG_MAX rounded down to a page)
// once no memory limit is configured.
const V1_UNLIMITED_BYTES = 9223372036854771712;

const DEFAULT_RESERVE_MB = 64;
const DEFAULT_MIN_AVAILABLE_MB = 96;
const DEFAULT_PROCESS_BUDGET_MB = 400;

const toPositiveNumber = value => {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
};

/**
 * Parses a cgroup memory value (`memory.max`, `memory.current`, ...).
 *
 * @param {string|number|null|undefined} raw
 * @returns {{ unlimited: boolean, mb: number|null }|null}
 */
export function parseCgroupMemoryValue(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (/^max$/i.test(text)) return { unlimited: true, mb: null };
  const bytes = Number(text);
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes >= V1_UNLIMITED_BYTES * 0.99 || bytes >= Number.MAX_SAFE_INTEGER) {
    return { unlimited: true, mb: null };
  }
  return { unlimited: false, mb: Math.round(bytes / MB) };
}

/**
 * Parses `/sys/fs/cgroup/memory.events` into `{ oom: n, oom_kill: n, ... }`.
 *
 * @param {string|null|undefined} raw
 * @returns {Object<string, number>}
 */
export function parseCgroupEvents(raw) {
  const events = {};
  for (const line of String(raw || '').split('\n')) {
    const match = line.trim().match(/^([a-z_]+)\s+(\d+)$/i);
    if (match) events[match[1]] = Number(match[2]);
  }
  return events;
}

function safeRead(readFile, filePath) {
  try {
    return readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Resolves the cgroup directories (overridable for tests / unusual mounts).
 *
 * @param {Object} [env]
 * @returns {{ v2Dir: string, v1Dir: string }}
 */
export function resolveCgroupMemoryPaths(env = process.env) {
  const v2Dir = typeof env.CONTAINER_MEMORY_CGROUP_DIR === 'string' && env.CONTAINER_MEMORY_CGROUP_DIR.trim()
    ? env.CONTAINER_MEMORY_CGROUP_DIR.trim()
    : '/sys/fs/cgroup';
  const v1Dir = typeof env.CONTAINER_MEMORY_V1_DIR === 'string' && env.CONTAINER_MEMORY_V1_DIR.trim()
    ? env.CONTAINER_MEMORY_V1_DIR.trim()
    : '/sys/fs/cgroup/memory';
  return { v2Dir, v1Dir };
}

/**
 * Reads the actual container memory limit, usage and OOM counters.
 *
 * @param {Object} [options]
 * @param {(p: string, enc?: string) => string} [options.readFile]
 * @param {{ v2Dir?: string, v1Dir?: string }} [options.paths]
 * @returns {{ source: string, limit_mb: number|null, usage_mb: number|null, oom: number|null, oom_kill: number|null, paths: Object }}
 */
export function readContainerMemory(options = {}) {
  const readFile = options.readFile || fs.readFileSync;
  const paths = { ...resolveCgroupMemoryPaths(), ...(options.paths || {}) };

  const v2LimitRaw = safeRead(readFile, path.join(paths.v2Dir, 'memory.max'));
  if (v2LimitRaw !== null) {
    const limit = parseCgroupMemoryValue(v2LimitRaw);
    const usage = parseCgroupMemoryValue(safeRead(readFile, path.join(paths.v2Dir, 'memory.current')));
    const events = parseCgroupEvents(safeRead(readFile, path.join(paths.v2Dir, 'memory.events')));
    return {
      source: CONTAINER_MEMORY_SOURCES.CGROUP_V2,
      limit_mb: limit && !limit.unlimited ? limit.mb : null,
      usage_mb: usage && !usage.unlimited ? usage.mb : null,
      oom: Number.isFinite(events.oom) ? events.oom : null,
      oom_kill: Number.isFinite(events.oom_kill) ? events.oom_kill : null,
      paths
    };
  }

  const v1LimitRaw = safeRead(readFile, path.join(paths.v1Dir, 'memory.limit_in_bytes'));
  if (v1LimitRaw !== null) {
    const limit = parseCgroupMemoryValue(v1LimitRaw);
    const usage = parseCgroupMemoryValue(safeRead(readFile, path.join(paths.v1Dir, 'memory.usage_in_bytes')));
    let oomKill = null;
    const oomControl = safeRead(readFile, path.join(paths.v1Dir, 'memory.oom_control'));
    if (oomControl !== null) {
      const match = String(oomControl).match(/oom_kill\s+(\d+)/i);
      if (match) oomKill = Number(match[1]);
    }
    return {
      source: CONTAINER_MEMORY_SOURCES.CGROUP_V1,
      limit_mb: limit && !limit.unlimited ? limit.mb : null,
      usage_mb: usage && !usage.unlimited ? usage.mb : null,
      oom: null,
      oom_kill: oomKill,
      paths
    };
  }

  return {
    source: CONTAINER_MEMORY_SOURCES.PROCESS_RSS,
    limit_mb: null,
    usage_mb: null,
    oom: null,
    oom_kill: null,
    paths
  };
}

/**
 * Shared container-wide memory guard.
 *
 * The guard is cheap to call: every check runs immediately before a heavy
 * phase (initialisation, API request, registry load, evidence enrichment or
 * result publication) and returns a JSON-friendly reading.
 */
export class ContainerMemoryGuard {
  /**
   * @param {Object} [options]
   * @param {number} [options.reserveMb=64] headroom for the web server & peaks
   * @param {number} [options.minAvailableMb=96] minimum a runner needs
   * @param {number} [options.processBudgetMb=400] RSS fallback budget (no cgroup)
   * @param {number} [options.containerLimitMb] override the measured limit
   * @param {() => Object} [options.readContainer] injectable cgroup reader
   * @param {() => number} [options.rssMb] injectable process RSS reader
   */
  constructor(options = {}) {
    this.reserveMb = toPositiveNumber(options.reserveMb) ?? DEFAULT_RESERVE_MB;
    this.minAvailableMb = toPositiveNumber(options.minAvailableMb) ?? DEFAULT_MIN_AVAILABLE_MB;
    this.processBudgetMb = toPositiveNumber(options.processBudgetMb) ?? DEFAULT_PROCESS_BUDGET_MB;
    this.containerLimitMb = toPositiveNumber(options.containerLimitMb);
    this.readContainer = options.readContainer
      || (() => readContainerMemory({ readFile: options.readFile, paths: options.paths }));
    this.readRssMb = options.rssMb || (() => Math.round(process.memoryUsage().rss / MB));
    this.checkpoints = [];
    this.peak = {
      process_rss_mb: null,
      container_usage_mb: null,
      available_mb: null
    };
  }

  /**
   * Measures the container and decides whether another heavy phase may start.
   *
   * @returns {Object}
   */
  probe() {
    const container = this.readContainer() || {};
    const processRssMb = this.readRssMb();
    const containerLimitMb = this.containerLimitMb
      ?? (Number.isFinite(container.limit_mb) ? container.limit_mb : null);
    const containerUsageMb = Number.isFinite(container.usage_mb) ? container.usage_mb : null;
    const hasContainerSignal = containerLimitMb !== null && containerUsageMb !== null;

    const availableMb = hasContainerSignal
      ? Math.round(containerLimitMb - containerUsageMb - this.reserveMb)
      : Math.round(this.processBudgetMb - processRssMb);
    const ok = hasContainerSignal
      ? availableMb >= this.minAvailableMb
      : processRssMb < this.processBudgetMb;

    const reading = {
      ok,
      status: ok ? MEMORY_GUARD_STATUS.OK : MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET,
      source: hasContainerSignal
        ? (container.source || CONTAINER_MEMORY_SOURCES.CGROUP_V2)
        : CONTAINER_MEMORY_SOURCES.PROCESS_RSS,
      container_limit_mb: containerLimitMb,
      container_usage_mb: hasContainerSignal ? containerUsageMb : null,
      reserve_mb: this.reserveMb,
      min_available_mb: this.minAvailableMb,
      available_mb: availableMb,
      process_rss_mb: processRssMb,
      process_budget_mb: this.processBudgetMb,
      oom_kill_count: Number.isFinite(container.oom_kill) ? container.oom_kill : null,
      oom_count: Number.isFinite(container.oom) ? container.oom : null,
      checked_at: new Date().toISOString()
    };

    if (reading.process_rss_mb !== null) {
      this.peak.process_rss_mb = Math.max(this.peak.process_rss_mb ?? 0, reading.process_rss_mb);
    }
    if (reading.container_usage_mb !== null) {
      this.peak.container_usage_mb = Math.max(this.peak.container_usage_mb ?? 0, reading.container_usage_mb);
    }
    if (reading.available_mb !== null) {
      this.peak.available_mb = this.peak.available_mb === null
        ? reading.available_mb
        : Math.min(this.peak.available_mb, reading.available_mb);
    }

    return reading;
  }

  /**
   * A guarded checkpoint before one heavy phase.
   *
   * @param {string} stage e.g. BEFORE_REGISTRY_LOAD, BEFORE_API_REQUEST,
   *   BEFORE_EVIDENCE_ENRICHMENT, BEFORE_RESULT_PUBLISH
   * @returns {Object} the reading with `stage`
   */
  check(stage) {
    const reading = { ...this.probe(), stage: stage || null };
    this.checkpoints.push(reading);
    // Bounded: diagnostics may never grow without bound.
    if (this.checkpoints.length > 128) this.checkpoints.splice(0, this.checkpoints.length - 128);
    return reading;
  }

  /**
   * Compact telemetry for a runner report.
   *
   * @returns {Object}
   */
  summary() {
    const blocked = this.checkpoints.filter(c => !c.ok);
    const last = this.checkpoints[this.checkpoints.length - 1] || null;
    return {
      status: blocked.length > 0 ? MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET : MEMORY_GUARD_STATUS.OK,
      checks: this.checkpoints.length,
      blocked_checks: blocked.length,
      blocked_stage: blocked[0]?.stage || null,
      source: last?.source || null,
      container_limit_mb: last?.container_limit_mb ?? null,
      container_usage_mb: last?.container_usage_mb ?? null,
      reserve_mb: last?.reserve_mb ?? this.reserveMb,
      min_available_mb: last?.min_available_mb ?? this.minAvailableMb,
      peak_process_rss_mb: this.peak.process_rss_mb,
      peak_container_usage_mb: this.peak.container_usage_mb,
      min_available_mb_seen: this.peak.available_mb
    };
  }
}

export default ContainerMemoryGuard;
