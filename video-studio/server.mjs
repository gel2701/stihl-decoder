#!/usr/bin/env node
/**
 * STIHLDecoder Video Studio — local server.
 *
 * Binds to 127.0.0.1 only. The browser UI talks to this process; heavy video
 * work runs locally with FFmpeg and never on the production web server.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

import { STUDIO_DIR, REPO_ROOT, dataPath, getDataDir, safeResolveInside, platformInfo } from './lib/paths.mjs';
import { readJson, writeJsonAtomic, nowIso, normalizeText } from './lib/util.mjs';
import { loadSettings, saveSettings, publicSettings, saveSecrets, loadSecrets, estimateExternalCost } from './lib/settings.mjs';
import { loadBrandProfile, saveBrandProfile, resetBrandProfile, renderBrandSummary, logoPath } from './lib/brand.mjs';
import { detectTools, probeMedia } from './lib/media.mjs';
import { terminologySnapshot, searchGlossary } from './lib/terminology.mjs';
import {
  listProjects, getProject, createProject, updateProject, projectFile, projectDir
} from './lib/projects.mjs';
import { importProjectSource, attachLocalFile, fetchYouTubeMetadata, parseYouTubeInput } from './lib/import.mjs';
import { importManualVoiceover, voiceCostPreview, detectTtsInfo } from './lib/voice.mjs';
import { translationCostPreview, normalizeSourceLanguage } from './lib/translate.mjs';
import { generateThumbnails, pickCandidateFrames, defaultHeadline, defaultKicker } from './lib/thumbnails.mjs';
import { listJobs, getJob, enqueueJob, cancelQueuedJob, kickWorker } from './lib/queue.mjs';
import { searchParts, generateCommercialKit, registerPublishedVideo, onlineCommerceStatus, resolveCommerceProducts, buildRegistrationPayload } from './lib/commerce.mjs';
import { exportPublicationPackage, computePublicationReadiness, buildProjectPreviews } from './lib/package.mjs';
import { applyTranslationEdits } from './lib/translation-edits.mjs';
import { runAutoPipeline } from './lib/autopilot.mjs';

const PUBLIC_DIR = path.join(STUDIO_DIR, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer'
  });
  res.end(body);
}

function sendError(res, status, error, extra = {}) {
  sendJson(res, status, { error: error?.message || String(error), code: error?.code || null, ...extra });
}

function sendFile(res, filePath, { download = null, headOnly = false } = {}) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendJson(res, 404, { error: 'Bestand niet gevonden.' });
    return;
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const range = res.req?.headers?.range;
  const headers = {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes'
  };
  if (download) headers['content-disposition'] = `attachment; filename="${download.replace(/["\\\r\n]/g, '_')}"`;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        headers['content-range'] = `bytes ${start}-${end}/${stat.size}`;
        headers['content-length'] = String(end - start + 1);
        res.writeHead(206, headers);
        if (headOnly) res.end(); else fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      res.end();
      return;
    }
  }
  headers['content-length'] = String(stat.size);
  res.writeHead(200, headers);
  if (headOnly) res.end(); else fs.createReadStream(filePath).pipe(res);
}

async function readJsonBody(req, limitBytes = 8 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      const error = new Error('Verzoek is te groot.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Ongeldige JSON in verzoek.');
    error.statusCode = 400;
    throw error;
  }
}

async function saveRawUpload(req, targetDir, filename, maxBytes = 8 * 1024 * 1024 * 1024) {
  fs.mkdirSync(targetDir, { recursive: true });
  const safeName = `upload${path.extname(filename || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin'}`;
  const target = path.join(targetDir, safeName);
  let total = 0;
  const nodeStream = req;
  const counter = new TransformCounter((n) => {
    total += n;
    if (total > maxBytes) throw new Error('Upload is te groot (maximaal 8 GB).');
  });
  await pipeline(nodeStream, counter, fs.createWriteStream(target));
  return target;
}

import { Transform } from 'node:stream';
function TransformCounter(onChunk) {
  return new Transform({
    transform(chunk, _enc, cb) {
      try { onChunk(chunk.length); cb(null, chunk); } catch (error) { cb(error); }
    }
  });
}

async function handleApi(req, res, urlObj) {
  const method = req.method || 'GET';
  const pathname = urlObj.pathname;

  // ---- Status -------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/status') {
    const tools = await detectTools();
    const brand = loadBrandProfile();
    const settingsInfo = publicSettings();
    const prod = await onlineCommerceStatus();
    const tts = await detectTtsInfo();
    return sendJson(res, 200, {
      name: 'STIHLDecoder Video Studio',
      version: '1.0.0',
      time: nowIso(),
      platform: platformInfo(),
      data_dir: getDataDir(),
      repo_root: REPO_ROOT,
      tools,
      tts,
      brand: renderBrandSummary(brand),
      brand_logo_available: Boolean(logoPath(brand)),
      settings: settingsInfo.settings,
      secrets: settingsInfo.secrets,
      terminology: terminologySnapshot(),
      commerce: prod,
      queue: listJobs().jobs.filter((j) => ['queued', 'running'].includes(j.status)).length
    });
  }

  // ---- Brand profile ------------------------------------------------------
  if (pathname === '/api/brand') {
    if (method === 'GET') return sendJson(res, 200, { brand: loadBrandProfile(), summary: renderBrandSummary() });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const brand = saveBrandProfile(body.brand || body);
      return sendJson(res, 200, { brand, summary: renderBrandSummary(brand) });
    }
    if (method === 'DELETE' || (method === 'POST' && urlObj.pathname.endsWith('/reset'))) {
      const brand = resetBrandProfile();
      return sendJson(res, 200, { brand, summary: renderBrandSummary(brand) });
    }
  }
  if (method === 'POST' && pathname === '/api/brand/reset') {
    const brand = resetBrandProfile();
    return sendJson(res, 200, { brand, summary: renderBrandSummary(brand) });
  }

  // ---- Settings & secrets --------------------------------------------------
  if (method === 'GET' && pathname === '/api/settings') {
    return sendJson(res, 200, publicSettings());
  }
  if (method === 'PUT' && pathname === '/api/settings') {
    const body = await readJsonBody(req);
    const saved = saveSettings(body.settings || body);
    return sendJson(res, 200, { settings: saved, secrets: publicSettings().secrets });
  }
  if (method === 'PUT' && pathname === '/api/settings/secrets') {
    const body = await readJsonBody(req);
    const status = saveSecrets(body.secrets || body);
    return sendJson(res, 200, { secrets: status });
  }
  if (method === 'POST' && pathname === '/api/settings/tools/refresh') {
    const tools = await detectTools({ force: true });
    return sendJson(res, 200, { tools });
  }

  // ---- Glossary / product search ------------------------------------------
  if (method === 'GET' && pathname === '/api/glossary') {
    return sendJson(res, 200, { query: urlObj.searchParams.get('q') || '', terms: searchGlossary(urlObj.searchParams.get('q') || '', { limit: 50 }) });
  }
  if (method === 'GET' && pathname === '/api/products/search') {
    const q = urlObj.searchParams.get('q') || '';
    return sendJson(res, 200, { query: q, results: await searchParts(q, { limit: 20 }) });
  }

  // ---- Projects -------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/projects') {
    return sendJson(res, 200, { projects: listProjects().map(projectSummary) });
  }
  if (method === 'POST' && pathname === '/api/projects') {
    const body = await readJsonBody(req);
    const project = createProject({
      title: body.title || 'Nieuw project',
      sourceType: body.source_type || 'file',
      sourceInput: body.input || '',
      rights: body.rights || {},
      options: body.options || {}
    });
    if (body.input) {
      // Local path, direct URL or YouTube link: resolve immediately. For YouTube
      // this keeps the fetched metadata even when no permitted source file is
      // available (status SOURCE_FILE_REQUIRED). Errors are kept on the project.
      try {
        const updated = await importProjectSource(project.id, { input: body.input, sourceType: body.source_type || 'file', rights: body.rights || null });
        return sendJson(res, 201, { project: updated });
      } catch (error) {
        return sendJson(res, 201, { project: getProject(project.id), warning: error.message });
      }
    }
    return sendJson(res, 201, { project });
  }
  if (pathname.startsWith('/api/projects/')) {
    const rest = pathname.slice('/api/projects/'.length).split('/');
    const projectId = rest[0];
    const action = rest.slice(1).join('/');
    const project = getProject(projectId);
    if (!project) return sendJson(res, 404, { error: 'Project niet gevonden.' });

    if (action === '' || action === '/') {
      if (method === 'GET') return sendJson(res, 200, { project, costs: projectCosts(project) });
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const updated = updateProject(projectId, (p) => {
          const next = { ...p };
          if (body.title !== undefined) next.title = String(body.title).slice(0, 200);
          if (body.titles) {
            next.titles = { ...(p.titles || {}), ...body.titles };
            next.title_meta = { ...(p.title_meta || {}) };
            for (const [lang, value] of Object.entries(body.titles)) {
              if (value === undefined) continue;
              next.title_meta[lang] = String(value || '').trim()
                ? { source: 'manual', updated_at: nowIso() }
                : { source: 'content-natural', updated_at: nowIso() };
            }
          }
          if (body.rights) next.rights = { ...p.rights, ...body.rights };
          if (body.options) next.options = normalizeMergedOptions(next, body.options);
          return next;
        });
        return sendJson(res, 200, { project: updated, costs: projectCosts(updated) });
      }
    }

    if (action === 'import' && method === 'POST') {
      const body = await readJsonBody(req);
      const updated = await importProjectSource(projectId, body);
      return sendJson(res, 200, { project: updated, metadata_only: updated.source?.status === 'SOURCE_FILE_REQUIRED' });
    }

    if (action === 'upload' && method === 'POST') {
      const filename = urlObj.searchParams.get('filename') || 'video.mp4';
      const uploaded = await saveRawUpload(req, projectFile(projectId, 'originals'), filename);
      let updated = getProject(projectId);
      updated = await attachLocalFile(updated, uploaded);
      updated = updateProject(projectId, () => updated);
      return sendJson(res, 200, { project: updated });
    }

    if (action === 'voiceover/upload' && method === 'POST') {
      const lang = urlObj.searchParams.get('lang') || 'nl';
      if (!['nl', 'de', 'en', 'original'].includes(lang)) return sendJson(res, 400, { error: 'Ongeldige taal.' });
      const filename = urlObj.searchParams.get('filename') || 'voice.mp3';
      const uploaded = await saveRawUpload(req, projectFile(projectId, 'voiceover'), filename, 512 * 1024 * 1024);
      const manual = await importManualVoiceover(project, lang, uploaded);
      const updated = updateProject(projectId, (p) => ({
        ...p,
        options: normalizeMergedOptions(p, { voice: { mode: 'manual' } }),
        voiceovers: {
          ...(p.voiceovers || {}),
          [lang]: { ...(p.voiceovers?.[lang] || {}), manualFile: manual.file, source: 'manual', duration: manual.duration }
        }
      }));
      return sendJson(res, 200, { project: updated, manual });
    }

    if (action === 'voiceover/path' && method === 'POST') {
      const body = await readJsonBody(req);
      const lang = body.lang || 'nl';
      if (!fs.existsSync(body.path || '')) return sendJson(res, 400, { error: 'Audiobestand niet gevonden.' });
      const manual = await importManualVoiceover(project, lang, path.resolve(body.path));
      const updated = updateProject(projectId, (p) => ({
        ...p,
        options: normalizeMergedOptions(p, { voice: { mode: 'manual' } }),
        voiceovers: { ...(p.voiceovers || {}), [lang]: { ...(p.voiceovers?.[lang] || {}), manualFile: manual.file, source: 'manual' } }
      }));
      return sendJson(res, 200, { project: updated, manual });
    }

    if (action === 'analyze' && method === 'POST') {
      const body = await readJsonBody(req);
      const enqueued = enqueueJob(projectId, 'analyze', { confirmPaidCalls: Boolean(body.confirmPaidCalls) });
      return sendJson(res, 202, enqueued);
    }

    if (action === 'analysis' && method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = updateProject(projectId, (p) => {
        const analysis = structuredClone(p.analysis || {});
        if (Array.isArray(body.steps)) {
          analysis.steps = body.steps.map((s, idx) => ({
            number: idx + 1,
            start: Number(s.start) || 0,
            end: Math.max(Number(s.end) || 0, (Number(s.start) || 0) + 0.5),
            title: normalizeText(s.text ?? s.title),
            text: normalizeText(s.text ?? s.title),
            source: s.source || 'manual',
            confidence: s.confidence ?? null,
            uncertain: Boolean(s.uncertain)
          })).filter((s) => s.text);
        }
        if (Array.isArray(body.transcript)) {
          analysis.transcript = body.transcript.map((t) => ({
            start: Number(t.start) || 0,
            end: Math.max(Number(t.end) || 0, (Number(t.start) || 0) + 0.2),
            text: normalizeText(t.text),
            confidence: t.confidence ?? null,
            uncertain: Boolean(t.uncertain)
          })).filter((t) => t.text);
        }
        if (Array.isArray(body.onscreen)) {
          const byId = new Map((analysis.onscreen || []).map((o, idx) => [idx, o]));
          analysis.onscreen = body.onscreen.map((o, idx) => ({ ...(byId.get(o.index ?? idx) || {}), ...o, replaceable: o.replaceable !== false && o.is_instruction !== false && !o.is_warning && !o.protected }))
            .filter((o) => Array.isArray(analysis.onscreen) && o);
        }
        if (Array.isArray(body.uncertainties)) {
          analysis.uncertainties = body.uncertainties;
        }
        return {
          ...p,
          analysis,
          // Manual edits invalidate translations and rendered outputs.
          translations: {},
          renders: [],
          package: null
        };
      });
      return sendJson(res, 200, { project: updated });
    }

    if (action === 'translate' && method === 'POST') {
      const body = await readJsonBody(req);
      const enqueued = enqueueJob(projectId, 'translate', { confirmPaidCalls: Boolean(body.confirmPaidCalls) });
      return sendJson(res, 202, enqueued);
    }

    if (action === 'translations' && method === 'PUT') {
      const body = await readJsonBody(req);
      let applied = null;
      const updated = updateProject(projectId, (p) => {
        applied = applyTranslationEdits(p, body.translations || {}, { approved: body.approved !== false });
        const readiness = computePublicationReadiness(applied.project);
        return { ...applied.project, publication_readiness: readiness };
      });
      return sendJson(res, 200, {
        project: updated,
        changed: applied?.changed || { langs: [], ranges: {}, units: [] },
        invalidated: applied?.invalidated || { project_renders: [], short_renders: [], thumbnails: [] },
        affected: { changed: applied?.changed || null, invalidated: applied?.invalidated || null }
      });
    }

    if (action === 'products' && method === 'PUT') {
      const body = await readJsonBody(req);
      const products = [];
      const seen = new Set();
      for (const item of Array.isArray(body.products) ? body.products.slice(0, 5) : []) {
        const partNumber = String(typeof item === 'string' ? item : (item.part_number || item.partNumber || '')).replace(/\D/g, '');
        if (!/^\d{11}$/.test(partNumber) || seen.has(partNumber)) continue;
        seen.add(partNumber);
        products.push({ part_number: partNumber, role: item.role || 'primary', source: item.source || 'studio' });
      }
      // Product links only change the description/package metadata, not the
      // rendered video itself: existing renders stay reusable.
      const updated = updateProject(projectId, (p) => ({ ...p, products, package: null }));
      const resolved = await resolveCommerceProducts(updated);
      return sendJson(res, 200, { project: updated, resolved });
    }

    if (action === 'commerce' && method === 'GET') {
      const kit = await generateCommercialKit(project);
      return sendJson(res, 200, { kit });
    }

    if (action === 'previews' && method === 'GET') {
      const kit = await generateCommercialKit(project);
      const previews = buildProjectPreviews(project, kit);
      return sendJson(res, 200, {
        previews,
        seo: kit.seo || null,
        titles: kit.titles,
        publication_readiness: computePublicationReadiness(project),
        channels: kit.resolved ? [...new Set(previews.map((p) => p.channel))] : []
      });
    }

    if (action === 'thumbnails' && method === 'POST') {
      const body = await readJsonBody(req);
      const enqueued = enqueueJob(projectId, 'thumbnails', {
        languages: body.languages || null,
        frameTimes: body.frameTimes || null,
        headlines: body.headlines || null,
        kickers: body.kickers || null
      });
      return sendJson(res, 202, enqueued);
    }
    if (action === 'thumbnails' && method === 'GET') {
      const candidates = project.source?.file ? await pickCandidateFrames(project, { count: 4 }) : [];
      return sendJson(res, 200, {
        thumbnails: project.thumbnails || null,
        candidates,
        defaults: {
          headlines: Object.fromEntries((project.options.languages || ['nl']).filter((l) => l !== 'original').map((l) => [l, project.thumbnails?.headlines?.[l] || defaultHeadline(project, l)])),
          kickers: Object.fromEntries((project.options.languages || ['nl']).filter((l) => l !== 'original').map((l) => [l, project.thumbnails?.kickers?.[l] || defaultKicker(project, l)]))
        }
      });
    }

    if (action === 'render' && method === 'POST') {
      const body = await readJsonBody(req);
      const enqueued = enqueueJob(projectId, 'render', {
        languages: body.languages || null,
        formats: body.formats || null,
        rerender: Boolean(body.rerender),
        confirmPaidCalls: Boolean(body.confirmPaidCalls)
      });
      return sendJson(res, 202, enqueued);
    }

    if (action === 'package' && method === 'POST') {
      const enqueued = enqueueJob(projectId, 'package', {});
      return sendJson(res, 202, enqueued);
    }

    if (action === 'auto' && method === 'POST') {
      const body = await readJsonBody(req);
      const enqueued = enqueueJob(projectId, 'auto', { confirmPaidCalls: Boolean(body.confirmPaidCalls) });
      return sendJson(res, 202, enqueued);
    }

    if (action === 'registration' && method === 'GET') {
      const payload = await buildRegistrationPayload(project);
      return sendJson(res, 200, { registration: payload, publish: project.publish || { published: false } });
    }

    if (action === 'publish' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await registerPublishedVideo(projectId, {
        youtubeUrl: body.youtube_url || body.youtubeUrl || '',
        publishedAt: body.published_at || body.publishedAt || null,
        confirmedActualPublish: Boolean(body.confirmed)
      });
      return sendJson(res, result.ok ? 200 : 422, result);
    }

    if (action === 'export-package-now' && method === 'POST') {
      // Direct export endpoint used by automated checks; the UI uses the queue.
      const result = await exportPublicationPackage(projectId);
      return sendJson(res, 200, result);
    }
  }

  // ---- Queue ---------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/jobs') {
    return sendJson(res, 200, listJobs());
  }
  if (pathname.startsWith('/api/jobs/')) {
    const jobId = pathname.slice('/api/jobs/'.length);
    if (method === 'GET') {
      const job = getJob(jobId);
      if (!job) return sendJson(res, 404, { error: 'Taak niet gevonden.' });
      return sendJson(res, 200, { job });
    }
    if (method === 'DELETE') {
      const job = cancelQueuedJob(jobId);
      if (!job) return sendJson(res, 404, { error: 'Taak niet gevonden.' });
      return sendJson(res, 200, { job });
    }
  }

  // ---- Files ---------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/file') {
    const projectId = urlObj.searchParams.get('project');
    const rel = urlObj.searchParams.get('path') || '';
    if (!projectId || !rel) return sendJson(res, 400, { error: 'project en path zijn verplicht.' });
    const root = projectDir(projectId);
    const target = safeResolveInside(root, rel);
    if (!target) return sendJson(res, 400, { error: 'Onveilig pad.' });
    return sendFile(res, target, { download: urlObj.searchParams.get('download') ? path.basename(target) : null });
  }
  if (method === 'GET' && pathname === '/api/logo') {
    const logo = logoPath(loadBrandProfile());
    if (!logo) return sendJson(res, 404, { error: 'Geen logo gevonden.' });
    return sendFile(res, logo);
  }

  // ---- Direct auto-convert from import form --------------------------------
  if (method === 'POST' && pathname === '/api/auto-convert') {
    const body = await readJsonBody(req);
    const settings = loadSettings();
    const project = createProject({
      title: body.title || 'Video',
      sourceType: body.source_type || 'file',
      sourceInput: body.input || '',
      rights: body.rights || { confirmed: false },
      options: {
        languages: body.languages?.length ? body.languages : settings.defaultLanguages,
        formats: body.formats?.length ? body.formats : settings.defaultFormats,
        voice: { mode: body.voice_mode || settings.defaultVoiceMode },
        createTrailer: body.createTrailer ?? settings.defaultCreateTrailer,
        allowPaidCalls: Boolean(body.confirmPaidCalls)
      }
    });
    const enqueued = enqueueJob(project.id, 'auto', { confirmPaidCalls: Boolean(body.confirmPaidCalls) });
    return sendJson(res, 202, { project, ...enqueued });
  }

  // ---- Cost preview --------------------------------------------------------
  if (method === 'GET' && pathname === '/api/cost-preview') {
    const projectId = urlObj.searchParams.get('project');
    const project = projectId ? getProject(projectId) : null;
    if (!project) return sendJson(res, 400, { error: 'Project niet gevonden.' });
    const preview = projectCosts(project, true);
    return sendJson(res, 200, preview);
  }

  return sendJson(res, 404, { error: 'Onbekende API-route.' });
}

function projectSummary(project) {
  return {
    id: project.id,
    title: project.title,
    created_at: project.created_at,
    updated_at: project.updated_at,
    source_status: project.source?.status || 'EMPTY',
    source_type: project.source?.type || null,
    analysis_status: project.analysis?.status || 'NOT_ANALYZED',
    renders: (project.renders || []).length,
    package_ready: Boolean(project.package),
    thumbnails_ready: Boolean(project.thumbnails?.variants?.length),
    published: Boolean(project.publish?.published)
  };
}

function normalizeMergedOptions(project, patch) {
  const current = project.options || {};
  const voice = { ...(current.voice || {}), ...(patch.voice || {}) };
  return {
    ...current,
    ...patch,
    languages: Array.isArray(patch.languages) ? patch.languages : current.languages,
    formats: Array.isArray(patch.formats) ? patch.formats : current.formats,
    voice
  };
}

function projectCosts(project, includeExternal = false) {
  const settings = loadSettings();
  if (!project?.analysis || project.analysis.status !== 'ANALYZED') {
    return { available: false, note: 'Analyseer eerst de video voor een kosteninschatting.', external_services: [] };
  }
  const transcribe = estimateExternalCost(settings, 'transcribe', project.analysis.duration || 0);
  const translate = translationCostPreview(project, settings);
  const voice = voiceCostPreview(project, settings);
  const services = [];
  if (settings.transcriptionProvider === 'openai') services.push({ kind: 'transcriptie', ...transcribe });
  if (translate.provider === 'openai') services.push({ kind: 'vertaling', ...translate });
  if (voice.mode === 'tts' && (voice.estimated_usd || 0) > 0) services.push({ kind: 'voice-over', ...voice });
  return {
    available: true,
    source_language: normalizeSourceLanguage(project.analysis, project),
    transcriptie: transcribe,
    vertaling: translate,
    voice_over: voice,
    external_services: services,
    total_estimated_usd: Math.round(services.reduce((sum, s) => sum + (Number(s.estimated_usd) || 0), 0) * 10000) / 10000,
    requires_confirmation: services.length > 0,
    provider_note: includeExternal ? 'Externe kosten worden altijd vooraf getoond en pas na bevestiging gemaakt.' : undefined
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, urlObj);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Methode niet toegestaan.' });
      return;
    }
    if (pathname === '/' || pathname === '/index.html') {
      sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
      return;
    }
    if (pathname === '/favicon.ico') {
      sendFile(res, path.join(REPO_ROOT, 'favicon-32x32.png'));
      return;
    }
    const staticTarget = safeResolveInside(PUBLIC_DIR, pathname.replace(/^\/+/, ''));
    if (staticTarget && fs.existsSync(staticTarget) && fs.statSync(staticTarget).isFile()) {
      sendFile(res, staticTarget, { headOnly: req.method === 'HEAD' });
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Niet gevonden');
  } catch (error) {
    const status = error.statusCode || (error.code === 'COST_CONFIRMATION_REQUIRED' ? 402 : 500);
    sendError(res, status, error, error.estimate ? { cost_estimate: error.estimate } : {});
  }
});

const settings = loadSettings();
loadSecrets();
const PORT = Number(process.env.VIDEO_STUDIO_PORT || process.env.PORT || settings.port || 4317);
const HOST = process.env.VIDEO_STUDIO_HOST || '127.0.0.1';

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
      spawn(command, [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (error) {
    console.warn(`Browser kon niet automatisch worden geopend: ${error.message}`);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`STIHLDecoder Video Studio draait op http://${HOST}:${PORT}`);
  console.log(`Datamap: ${getDataDir()}`);
  kickWorker();
  if (process.env.VIDEO_STUDIO_OPEN_BROWSER === '1') {
    const openHost = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
    openBrowser(`http://${openHost}:${PORT}`);
  }
});

server.on('error', (error) => {
  console.error(`[video-studio] serverfout: ${error.message}`);
  process.exit(1);
});

export { server };
