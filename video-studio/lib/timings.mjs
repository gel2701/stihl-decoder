/**
 * Processing-time measurements per workflow phase.
 *
 * Every phase records wall-clock seconds between its start and end plus the
 * amount of work it reused (analysis caches, translation caches, existing
 * renders). The records are persisted on the project so a repeated render
 * reports the real totals instead of estimates.
 */
import { updateProject } from './projects.mjs';
import { nowIso, round } from './util.mjs';

export function createPhaseTracker(phases = {}) {
  const startedAt = new Map();
  return {
    start(phase, meta = {}) {
      startedAt.set(phase, Date.now());
      const next = {
        ...(phases[phase] || {}),
        ...meta,
        status: 'running',
        started_at: nowIso()
      };
      delete next.error;
      phases[phase] = next;
      return phases[phase];
    },
    finish(phase, meta = {}) {
      const start = startedAt.get(phase) ?? Date.now();
      const seconds = round((Date.now() - start) / 1000, 1);
      const next = {
        ...(phases[phase] || {}),
        ...meta,
        status: 'done',
        seconds,
        finished_at: nowIso()
      };
      // A successful retry must not keep the error text of an earlier failed run.
      delete next.error;
      phases[phase] = next;
      startedAt.delete(phase);
      return phases[phase];
    },
    fail(phase, error) {
      const start = startedAt.get(phase) ?? Date.now();
      phases[phase] = {
        ...(phases[phase] || {}),
        status: 'error',
        seconds: round((Date.now() - start) / 1000, 1),
        error: String(error?.message || error).slice(0, 300),
        finished_at: nowIso()
      };
      startedAt.delete(phase);
      return phases[phase];
    },
    record(phase, seconds, meta = {}) {
      const next = { ...(phases[phase] || {}), ...meta, status: 'done', seconds: round(Number(seconds) || 0, 1), finished_at: nowIso() };
      delete next.error;
      phases[phase] = next;
      return phases[phase];
    },
    snapshot() {
      const total = Object.values(phases).reduce((sum, p) => sum + (p.status === 'done' ? Number(p.seconds) || 0 : 0), 0);
      return { ...phases, total_done_seconds: round(total, 1) };
    }
  };
}

/** Persist the phase timings on the project (`project.metrics.phases`). */
export function persistTimings(projectId, tracker) {
  const snapshot = tracker.snapshot();
  const updatedAt = nowIso();
  updateProject(projectId, (p) => ({
    ...p,
    metrics: {
      ...(p.metrics || {}),
      phases: snapshot,
      timings_updated_at: updatedAt
    }
  }));
  return snapshot;
}
