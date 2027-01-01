/**
 * Project store. Every video project keeps source originals, analysis, edits,
 * renders, caches and export package together under <dataDir>/projects/<id>.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, ensureDir, slugify } from './paths.mjs';
import { readJson, writeJsonAtomic, nowIso, sha256, ALLOWED_LANGUAGES, ALLOWED_FORMATS } from './util.mjs';

let activeProjectId = null;

export function projectsRoot() {
  return ensureDir('projects');
}

export function projectDir(id) {
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(String(id || ''))) throw new Error('Ongeldig project-ID.');
  return dataPath('projects', id);
}

export function projectFile(id, ...rest) {
  return path.join(projectDir(id), ...rest);
}

export function getProject(id) {
  return readJson(projectFile(id, 'project.json'), null);
}

export function listProjects() {
  const root = projectsRoot();
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const project = getProject(entry.name);
    if (project) out.push(project);
  }
  out.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return out;
}

export function saveProject(project) {
  if (!project?.id) throw new Error('Project mist een ID.');
  project.updated_at = nowIso();
  writeJsonAtomic(projectFile(project.id, 'project.json'), project);
  return project;
}

export function updateProject(id, mutator) {
  const project = getProject(id);
  if (!project) throw new Error(`Project niet gevonden: ${id}`);
  const next = typeof mutator === 'function' ? mutator(project) : { ...project, ...mutator };
  return saveProject(next || project);
}

export function createProject({
  title = 'Nieuw project',
  sourceType = 'file',
  sourceInput = '',
  rights = {},
  options = {}
} = {}) {
  const baseSlug = slugify(title || 'project');
  const id = `${baseSlug}-${sha256(`${Date.now()}-${Math.random()}`).slice(0, 6)}`;
  const project = {
    id,
    schema_version: 1,
    title,
    created_at: nowIso(),
    updated_at: nowIso(),
    rights: {
      confirmed: Boolean(rights.confirmed),
      basis: rights.basis || 'user-supplied',
      channel_verified: Boolean(rights.channel_verified),
      notes: rights.notes || '',
      allow_text_replacement: rights.allow_text_replacement !== false
    },
    source: {
      type: sourceType,
      input: sourceInput,
      metadata: null,
      file: null,
      filename: null,
      probe: null,
      status: sourceInput ? 'NEW' : 'EMPTY',
      acquired_at: null
    },
    titles: {},
    options: normalizeOptions(options),
    products: [],
    analysis: emptyAnalysis(),
    translations: {},
    voiceovers: {},
    thumbnails: null,
    renders: [],
    package: null,
    publish: { published: false },
    jobs: [],
    log: []
  };
  fs.mkdirSync(projectDir(id), { recursive: true });
  fs.mkdirSync(projectFile(id, 'originals'), { recursive: true });
  return saveProject(project);
}

export function emptyAnalysis() {
  return {
    status: 'NOT_ANALYZED',
    analyzed_at: null,
    duration: 0,
    language_detected: null,
    transcript: [],
    transcript_status: null,
    onscreen: [],
    steps: [],
    models: [],
    parts: [],
    suggested_parts: [],
    oem_numbers: [],
    tools: [],
    warnings: [],
    topics: [],
    silences: [],
    scenes: [],
    uncertainties: [],
    focus_x: 0.5,
    repositioning: null,
    caches: {}
  };
}

export function normalizeOptions(input = {}) {
  const languages = [...new Set((Array.isArray(input.languages) ? input.languages : ['nl', 'de'])
    .map((lang) => String(lang).toLowerCase()))].filter((lang) => ALLOWED_LANGUAGES.includes(lang));
  const formats = [...new Set((Array.isArray(input.formats) ? input.formats : ['youtube-16x9'])
    .map((f) => String(f)))].filter((f) => Object.prototype.hasOwnProperty.call(ALLOWED_FORMATS, f));
  const voiceMode = ['none', 'original', 'tts', 'manual'].includes(input.voice?.mode) ? input.voice.mode : (input.voiceMode || 'none');
  return {
    languages: languages.length ? languages : ['nl'],
    formats: formats.length ? formats : ['youtube-16x9'],
    style: input.style || 'stihldecoder',
    removeSilence: input.removeSilence !== false,
    replaceOnScreenText: input.replaceOnScreenText !== false,
    burnSubtitles: input.burnSubtitles !== false,
    createTrailer: Boolean(input.createTrailer),
    trailerSeconds: Number(input.trailerSeconds) > 0 ? Math.min(90, Number(input.trailerSeconds)) : 20,
    focusX: Number.isFinite(Number(input.focusX)) ? Math.min(1, Math.max(0, Number(input.focusX))) : null,
    voice: {
      mode: voiceMode,
      ttsProvider: input.voice?.ttsProvider || null,
      voiceId: input.voice?.voiceId || null,
      rate: Number(input.voice?.rate) > 0 ? Math.min(2, Number(input.voice.rate)) : 1,
      volume: Number.isFinite(Number(input.voice?.volume)) ? Math.min(3, Math.max(0, Number(input.voice.volume))) : 1,
      manualFiles: input.voice?.manualFiles && typeof input.voice.manualFiles === 'object' ? { ...input.voice.manualFiles } : {},
      musicFile: input.voice?.musicFile || null,
      musicVolume: Number.isFinite(Number(input.voice?.musicVolume)) ? Math.min(1, Math.max(0, Number(input.voice.musicVolume))) : 0.12,
      musicRightsConfirmed: Boolean(input.voice?.musicRightsConfirmed)
    },
    allowPaidCalls: Boolean(input.allowPaidCalls)
  };
}

export function appendProjectLog(id, message) {
  const project = getProject(id);
  if (!project) return null;
  project.log = [...(project.log || []), { at: nowIso(), message: String(message).slice(0, 500) }].slice(-200);
  return saveProject(project);
}

export function setActiveProject(id) {
  activeProjectId = id || null;
  return activeProjectId;
}

export function getActiveProjectId() {
  return activeProjectId;
}
