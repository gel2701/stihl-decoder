/**
 * Persistent job queue. Jobs are processed sequentially in one worker so a
 * batch of multiple videos runs one after another. Interrupted jobs resume on
 * the next start; duplicate pending jobs for the same project and kind are
 * never queued twice.
 */
import { dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic, nowIso, sha256, hashObject, clamp } from './util.mjs';
import { getProject, updateProject, appendProjectLog } from './projects.mjs';
import { importProjectSource } from './import.mjs';
import { analyzeProjectMedia } from './analysis.mjs';
import { translateProject } from './translate.mjs';
import { generateThumbnails } from './thumbnails.mjs';
import { renderProject } from './render.mjs';
import { exportPublicationPackage } from './package.mjs';
import { runAutoPipeline } from './autopilot.mjs';

const MAX_JOBS_KEPT = 200;
let queue = null;
let workerRunning = false;
let currentJobId = null;

function queueFile() {
  ensureDir();
  return dataPath('queue.json');
}

function loadQueue() {
  if (queue) return queue;
  const stored = readJson(queueFile(), null);
  queue = stored && Array.isArray(stored.jobs) ? stored : { schema_version: 1, jobs: [] };
  // Resume: jobs that were running when the process stopped go back to the queue.
  for (const job of queue.jobs) {
    if (job.status === 'running') {
      job.status = 'queued';
      job.resumed = true;
      job.stage = 'wachtrij (hervat na onderbreking)';
      job.updated_at = nowIso();
    }
  }
  saveQueue();
  return queue;
}

function saveQueue() {
  if (!queue) return;
  queue.updated_at = nowIso();
  if (queue.jobs.length > MAX_JOBS_KEPT) {
    const finished = queue.jobs.filter((j) => ['done', 'error', 'cancelled'].includes(j.status));
    const active = queue.jobs.filter((j) => !['done', 'error', 'cancelled'].includes(j.status));
    const keepFinished = finished.slice(-Math.max(0, MAX_JOBS_KEPT - active.length));
    queue.jobs = [...queue.jobs.filter((j) => keepFinished.includes(j) || active.includes(j))];
  }
  writeJsonAtomic(queueFile(), queue);
}

export function listJobs() {
  const q = loadQueue();
  return {
    worker_running: workerRunning,
    current_job_id: currentJobId,
    jobs: q.jobs.slice().reverse().map(jobSummary)
  };
}

export function getJob(id) {
  const job = loadQueue().jobs.find((j) => j.id === id);
  return job ? { ...job } : null;
}

function jobSummary(job) {
  return {
    id: job.id,
    project_id: job.project_id,
    project_title: job.project_title,
    kind: job.kind,
    status: job.status,
    progress: job.progress ?? 0,
    stage: job.stage || null,
    detail: job.detail || null,
    error: job.error || null,
    created_at: job.created_at,
    started_at: job.started_at || null,
    finished_at: job.finished_at || null,
    eta_seconds: job.eta_seconds ?? null,
    resumed: Boolean(job.resumed),
    payload: job.payload || {}
  };
}

export function enqueueJob(projectId, kind, payload = {}) {
  const supported = ['import', 'analyze', 'translate', 'thumbnails', 'render', 'package', 'auto'];
  if (!supported.includes(kind)) throw new Error(`Onbekende taak: ${kind}`);
  const project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const q = loadQueue();
  const payloadKey = hashObject(payload).slice(0, 12);
  const duplicate = q.jobs.find((j) => j.project_id === projectId && j.kind === kind && ['queued', 'running'].includes(j.status) && hashObject(j.payload || {}).slice(0, 12) === payloadKey);
  if (duplicate) return { job: { ...duplicate }, duplicate: true };
  // A pending full auto job already covers the individual follow-up steps.
  if (kind !== 'auto') {
    const pendingAuto = q.jobs.find((j) => j.project_id === projectId && j.kind === 'auto' && j.status === 'queued');
    if (pendingAuto) return { job: { ...pendingAuto }, duplicate: true };
  }
  const job = {
    id: `job_${Date.now()}_${sha256(`${projectId}:${kind}:${payloadKey}`).slice(0, 6)}`,
    project_id: projectId,
    project_title: project.title,
    kind,
    payload,
    status: 'queued',
    progress: 0,
    stage: 'wachtrij',
    detail: null,
    error: null,
    created_at: nowIso(),
    started_at: null,
    finished_at: null,
    eta_seconds: null,
    log: []
  };
  q.jobs.push(job);
  saveQueue();
  appendProjectLog(projectId, `Taak in wachtrij: ${kind}`);
  kickWorker();
  return { job: jobSummary(job), duplicate: false };
}

export function cancelQueuedJob(id) {
  const q = loadQueue();
  const job = q.jobs.find((j) => j.id === id);
  if (!job) return null;
  if (job.status === 'queued') {
    job.status = 'cancelled';
    job.finished_at = nowIso();
    saveQueue();
  }
  return jobSummary(job);
}

export function kickWorker() {
  if (workerRunning) return;
  setImmediate(() => { processQueue().catch((error) => console.error('[queue] worker error:', error.message)); });
}

async function processQueue() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    for (;;) {
      const q = loadQueue();
      const next = q.jobs.find((j) => j.status === 'queued');
      if (!next) break;
      await runJob(next);
    }
  } finally {
    workerRunning = false;
    currentJobId = null;
  }
}

async function runJob(job) {
  const q = loadQueue();
  const stored = q.jobs.find((j) => j.id === job.id);
  if (!stored) return;
  currentJobId = stored.id;
  stored.status = 'running';
  stored.started_at = nowIso();
  stored.stage = 'starten';
  stored.progress = 1;
  stored.updated_at = nowIso();
  saveQueue();
  const startedMs = Date.now();
  const onProgress = (event = {}) => {
    const pct = clamp(Number(event.progress ?? stored.progress ?? 0), 0, 100);
    stored.progress = pct;
    stored.stage = event.stage || stored.stage;
    stored.detail = event.detail || null;
    const elapsed = (Date.now() - startedMs) / 1000;
    if (pct > 3 && elapsed > 1) {
      const remaining = (elapsed / pct) * (100 - pct);
      stored.eta_seconds = Math.max(0, Math.round(remaining));
    }
    stored.updated_at = nowIso();
    saveQueue();
  };
  try {
    await executeJob(stored, stored.payload || {}, onProgress);
    stored.status = 'done';
    stored.progress = 100;
    stored.stage = 'klaar';
    stored.detail = null;
    stored.finished_at = nowIso();
    stored.eta_seconds = 0;
    appendProjectLog(stored.project_id, `Taak afgerond: ${stored.kind}`);
  } catch (error) {
    stored.status = 'error';
    stored.error = String(error?.message || error).slice(0, 800);
    stored.stage = 'fout';
    stored.finished_at = nowIso();
    stored.eta_seconds = null;
    appendProjectLog(stored.project_id, `Taak mislukt (${stored.kind}): ${stored.error}`);
  }
  stored.updated_at = nowIso();
  saveQueue();
}

async function executeJob(job, payload, onProgress) {
  const projectId = job.project_id;
  switch (job.kind) {
    case 'import': {
      onProgress({ stage: 'import', progress: 20, detail: 'Bronbestand en metadata ophalen' });
      const project = await importProjectSource(projectId, payload);
      if (project.source?.status === 'SOURCE_FILE_REQUIRED') {
        throw new Error(project.source.required_action || 'Bronbestand vereist. Lever het bestand aan; de metadata blijft behouden.');
      }
      onProgress({ stage: 'import', progress: 100, detail: 'Import klaar' });
      return project;
    }
    case 'analyze': {
      const project = getProject(projectId);
      const analysis = await analyzeProjectMedia(project, {
        confirmPaidCalls: Boolean(payload.confirmPaidCalls),
        onProgress: (ev) => onProgress({ stage: `analyse: ${ev.stage}`, progress: clamp(5 + ev.progress * 0.4, 5, 45), detail: ev.detail })
      });
      updateProject(projectId, (p) => ({ ...p, analysis }));
      onProgress({ stage: 'analyse', progress: 100, detail: 'Analyse klaar' });
      return analysis;
    }
    case 'translate': {
      const project = getProject(projectId);
      const result = await translateProject(project, { confirmPaidCalls: Boolean(payload.confirmPaidCalls) });
      if (result.errors?.length) {
        const err = new Error(`Vertaling onvolledig: ${result.errors.map((e) => `${e.lang}: ${e.message}`).join('; ')}`);
        err.errors = result.errors;
        throw err;
      }
      updateProject(projectId, (p) => ({ ...p, translations: { ...p.translations, ...result.translations } }));
      onProgress({ stage: 'vertaling', progress: 100, detail: 'Vertaling klaar' });
      return result;
    }
    case 'thumbnails': {
      onProgress({ stage: 'thumbnails', progress: 30, detail: 'Frames kiezen en thumbnails opmaken' });
      const result = await generateThumbnails(projectId, payload);
      onProgress({ stage: 'thumbnails', progress: 100, detail: 'Thumbnails klaar' });
      return result.thumbnails;
    }
    case 'render': {
      const result = await renderProject(projectId, {
        ...payload,
        confirmPaidCalls: Boolean(payload.confirmPaidCalls),
        onProgress: (ev) => onProgress({ stage: ev.stage, progress: clamp(10 + (ev.progress || 0) * 0.9, 10, 100), detail: ev.detail })
      });
      onProgress({ stage: 'render', progress: 100, detail: 'Render klaar' });
      return { renders: result.renders.map((r) => ({ key: r.key, file: r.file })) };
    }
    case 'package': {
      onProgress({ stage: 'pakket', progress: 40, detail: 'Publicatiepakket samenstellen' });
      const result = await exportPublicationPackage(projectId);
      onProgress({ stage: 'pakket', progress: 100, detail: 'Pakket klaar' });
      return result.package;
    }
    case 'auto': {
      const result = await runAutoPipeline(projectId, {
        confirmPaidCalls: Boolean(payload.confirmPaidCalls),
        onProgress
      });
      return result;
    }
    default:
      throw new Error(`Onbekende taak: ${job.kind}`);
  }
}
