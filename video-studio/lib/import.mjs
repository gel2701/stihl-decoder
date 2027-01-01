/**
 * Video import: YouTube metadata (public oEmbed + verified publication
 * timestamp through the existing STIHLDecoder module), local files and direct
 * media URLs. No download restrictions or access controls are bypassed:
 * YouTube download runs only for sources the owner is allowed to use, with an
 * explicitly installed yt-dlp tool; otherwise the studio asks for the file and
 * keeps all fetched metadata.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, dataPath, ensureDir } from './paths.mjs';
import { runProcess, sha256, nowIso, readJson } from './util.mjs';
import { loadSettings, getSecret } from './settings.mjs';
import { projectFile, getProject, updateProject } from './projects.mjs';
import { probeMedia } from './media.mjs';

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi', '.mts', '.mpeg', '.mpg']);
const YOUTUBE_CHANNEL_ID = 'UCRpgQkqBA26f1KwNw6IMyog';

let publicationModule = null;
async function publicationFetcher() {
  if (!publicationModule) {
    try {
      publicationModule = await import(fileURLToPath(new URL('../../src/video/YouTubePublicationMetadata.js', import.meta.url)));
    } catch {
      publicationModule = null;
    }
  }
  return publicationModule;
}

export function parseYouTubeInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
      return { id: raw, url: `https://www.youtube.com/watch?v=${raw}`, is_short: false };
    }
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let id = null;
  let isShort = false;
  if (host === 'youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] || null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') {
        id = parts[1] || null;
        isShort = parts[0] === 'shorts';
      }
    }
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(id || ''))) return null;
  return {
    id,
    url: isShort ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    is_short: isShort
  };
}

export async function fetchYouTubeMetadata(input, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const parsed = typeOfYouTube(input);
  if (!parsed) throw new Error('Geen geldige YouTube-link of Shorts-link.');
  const canonical = parsed.url;
  const metadata = {
    youtube_id: parsed.id,
    url: canonical,
    is_short: parsed.is_short,
    title: null,
    author: null,
    author_url: null,
    thumbnail_url: null,
    published_at: null,
    published_at_source: null,
    published_at_status: 'MISSING',
    channel_matches_configured: null,
    oembed_status: 'UNKNOWN',
    fetched_at: nowIso(),
    warnings: []
  };
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
    const res = await fetchImpl(oembedUrl, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    if (res.ok) {
      const body = await res.json();
      metadata.title = body.title || null;
      metadata.author = body.author_name || null;
      metadata.author_url = body.author_url || null;
      metadata.thumbnail_url = body.thumbnail_url || `https://i.ytimg.com/vi/${parsed.id}/hqdefault.jpg`;
      metadata.oembed_status = 'OK';
      const channelId = (String(metadata.author_url || '').match(/channel\/([A-Za-z0-9_-]+)/) || [])[1] || null;
      metadata.channel_id = channelId;
      if (channelId) metadata.channel_matches_configured = channelId === YOUTUBE_CHANNEL_ID;
      else if (metadata.author_url) metadata.channel_matches_configured = /stihldecoder/i.test(metadata.author_url);
    } else {
      metadata.oembed_status = `HTTP_${res.status}`;
      metadata.warnings.push(`oEmbed gaf HTTP ${res.status}; titel en auteur konden niet worden opgehaald.`);
    }
  } catch (error) {
    metadata.oembed_status = 'UNAVAILABLE';
    metadata.warnings.push(`YouTube-metadata niet bereikbaar: ${error.message}`);
  }
  try {
    const mod = await publicationFetcher();
    if (mod?.fetchYouTubePublicationMetadata) {
      const pub = await mod.fetchYouTubePublicationMetadata(parsed.id, {
        apiKey: getSecret('YOUTUBE_API_KEY'),
        fetchImpl,
        timeoutMs
      });
      metadata.published_at = pub.found ? pub.publishedAt : null;
      metadata.published_at_source = pub.source || null;
      metadata.published_at_status = pub.found ? 'VALID' : 'MISSING';
      if (!pub.found) metadata.published_at_error = pub.error || 'UPLOAD_DATE_MISSING';
    }
  } catch (error) {
    metadata.warnings.push(`Publicatiedatum niet opgehaald: ${error.message}`);
  }
  return metadata;
}

function typeOfYouTube(input) {
  return parseYouTubeInput(input);
}

export async function toolAvailable(command, args = ['--version']) {
  try {
    const res = await runProcess(command, args, { allowFailure: true, timeoutMs: 6000 });
    return res.code === 0;
  } catch {
    return false;
  }
}

async function downloadWithYtDlp(url, outputTemplate, settings) {
  const binary = settings.ytDlpPath || 'yt-dlp';
  const res = await runProcess(binary, [
    '--no-playlist', '--no-progress', '--restrict-filenames',
    '-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best',
    '-o', outputTemplate, url
  ], { timeoutMs: 30 * 60 * 1000, allowFailure: true });
  if (res.code !== 0) {
    return { ok: false, error: (res.stderr || '').slice(-400) || 'yt-dlp mislukt' };
  }
  return { ok: true };
}

/**
 * Resolve the source file for a project. Metadata stays on the project even
 * when no permitted source is available (status SOURCE_FILE_REQUIRED).
 */
export async function importProjectSource(projectId, { input = null, sourceType = null, localPath = null, rights = null, fetchImpl = fetch } = {}) {
  const settings = loadSettings();
  const project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const type = sourceType || project.source?.type || 'file';
  if (rights) {
    project.rights = {
      ...project.rights,
      ...rights,
      confirmed: rights.confirmed === undefined ? project.rights.confirmed : Boolean(rights.confirmed)
    };
  }
  const rawInput = String(input ?? project.source?.input ?? '').trim();
  project.source.input = rawInput;

  if (type === 'youtube') {
    const metadata = await fetchYouTubeMetadata(rawInput || project.source.input, { fetchImpl });
    project.source = {
      ...project.source,
      type: 'youtube',
      input: rawInput || metadata.url,
      metadata,
      status: project.source.file ? 'READY' : 'SOURCE_FILE_REQUIRED'
    };
    if (!project.title || project.title === 'Nieuw project') project.title = metadata.title || 'YouTube-video';
    // Only permitted sources: the owner confirms rights/basis AND yt-dlp is
    // explicitly enabled. No access controls are bypassed.
    const allowedBasis = ['own-youtube-channel', 'licensed', 'own-work'].includes(project.rights.basis);
    if (!project.source.file) {
      if (settings.ytDlpEnabled && project.rights.confirmed && allowedBasis && !metadata.is_short) {
        const originals = projectFile(project.id, 'originals');
        fs.mkdirSync(originals, { recursive: true });
        const template = path.join(originals, 'source.%(ext)s');
        const download = await downloadWithYtDlp(metadata.url, template, settings);
        if (download.ok) {
          const found = fs.readdirSync(originals).find((name) => /^source\./.test(name));
          if (found) {
            project.source.file = path.join(originals, found);
            project.source.filename = found;
            project.source.status = 'READY';
            project.source.acquired_at = nowIso();
            project.source.acquisition = 'yt-dlp (eigen kanaal / licentie bevestigd)';
          }
        } else {
          project.source.download_error = download.error;
        }
      }
      if (!project.source.file) {
        project.source.status = 'SOURCE_FILE_REQUIRED';
        project.source.required_action = 'Lever het bronbestand (MP4 of ander gangbaar formaat) van deze video. Alle metadata blijft behouden.';
      }
    }
    if (project.source.file && fs.existsSync(project.source.file)) {
      project.source.probe = await probeMedia(project.source.file);
    }
    return updateProject(project.id, (p) => ({ ...project }));
  }

  if (type === 'url') {
    project.source = { ...project.source, type: 'url', input: rawInput };
    if (!project.rights.confirmed) {
      project.source.status = 'RIGHTS_REQUIRED';
      project.source.required_action = 'Bevestig eerst dat je toestemming hebt om dit bronmateriaal te gebruiken en te bewerken.';
      return updateProject(project.id, (p) => ({ ...project }));
    }
    try {
      const res = await fetchImpl(rawInput, { signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = String(res.headers.get('content-type') || '');
      if (!/video|octet-stream/i.test(contentType)) throw new Error(`Geen direct videobestand (content-type: ${contentType || 'onbekend'}).`);
      const ext = path.extname(new URL(rawInput).pathname).toLowerCase() || '.mp4';
      if (!ALLOWED_EXTENSIONS.has(ext)) throw new Error(`Bestandstype ${ext} wordt niet ondersteund.`);
      const originals = projectFile(project.id, 'originals');
      fs.mkdirSync(originals, { recursive: true });
      const target = path.join(originals, `source${ext}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(target, buffer);
      project.source.file = target;
      project.source.filename = path.basename(target);
      project.source.status = 'READY';
      project.source.acquired_at = nowIso();
      project.source.acquisition = 'directe mediabestands-URL (rechten bevestigd)';
      project.source.probe = await probeMedia(target);
    } catch (error) {
      project.source.status = 'SOURCE_FILE_REQUIRED';
      project.source.download_error = error.message;
      project.source.required_action = 'Directe download is niet gelukt. Lever het bronbestand lokaal aan; de metadata blijft behouden.';
    }
    return updateProject(project.id, (p) => ({ ...project }));
  }

  // Local file path.
  if (!rawInput) {
    project.source = { ...project.source, type: 'file', status: project.source.file ? 'READY' : 'EMPTY' };
    return updateProject(project.id, (p) => ({ ...project }));
  }
  const resolved = path.resolve(rawInput);
  if (!fs.existsSync(resolved)) {
    project.source = { ...project.source, type: 'file', status: 'SOURCE_FILE_REQUIRED', required_action: 'Het opgegeven bestand bestaat niet. Kies het juiste bestand.' };
    return updateProject(project.id, (p) => ({ ...project }));
  }
  if (!ALLOWED_EXTENSIONS.has(path.extname(resolved).toLowerCase())) {
    throw new Error('Dit bestandsformaat wordt niet ondersteund. Gebruik MP4, MOV, MKV, WEBM, M4V, AVI, MTS of MPEG.');
  }
  const copied = await attachLocalFile(project, resolved);
  return updateProject(project.id, () => copied);
}

export async function attachLocalFile(project, filePath, { filename = null, move = false } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) throw new Error('Bestandsformaat niet ondersteund.');
  const originals = projectFile(project.id, 'originals');
  fs.mkdirSync(originals, { recursive: true });
  const baseName = (filename || path.basename(filePath)).replace(/[^\w.\-() ]+/g, '_');
  const safeName = `source${ext}`;
  const target = path.join(originals, safeName);
  // Preserve the original file: copy unless it already lives in originals.
  if (path.resolve(filePath) !== path.resolve(target)) {
    if (move) fs.renameSync(filePath, target);
    else fs.copyFileSync(filePath, target);
  }
  const probe = await probeMedia(target);
  project.source = {
    ...project.source,
    file: target,
    filename: baseName,
    original_sha256: sha256(fs.readFileSync(target)).slice(0, 32),
    status: 'READY',
    acquired_at: nowIso(),
    probe,
    metadata: project.source.metadata || null
  };
  if (!project.source.metadata && project.title === 'Nieuw project') project.title = baseName.replace(/\.[^.]+$/, '');
  return project;
}

export function importSupportInfo(settings = loadSettings()) {
  const ffmpeg = settings.ffmpegPath || process.env.FFMPEG_PATH || 'ffmpeg';
  return {
    allowed_extensions: [...ALLOWED_EXTENSIONS],
    youtube_channel_id: YOUTUBE_CHANNEL_ID,
    yt_dlp_enabled: Boolean(settings.ytDlpEnabled),
    yt_dlp_path: settings.ytDlpPath || 'yt-dlp',
    ffmpeg_configured: ffmpeg
  };
}

export function listOriginalFiles(projectId) {
  const dir = projectFile(projectId, 'originals');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((name) => path.join(dir, name));
}
