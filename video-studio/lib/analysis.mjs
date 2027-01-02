/**
 * Automatic video analysis: speech transcription (local Whisper CLI preferred,
 * configurable OpenAI-compatible API, or none), on-screen text via OCR,
 * instruction steps timeline, machine models, OEM numbers, tools, warnings and
 * uncertainties. All results are cached by source hash so a repeat run never
 * redoes the same paid or slow work.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic, hashObject, normalizeText, nowIso, sha256, round, runProcess } from './util.mjs';
import { loadSettings, getSecret, estimateExternalCost } from './settings.mjs';
import {
  probeMedia, extractAudioWav, detectSilences, detectScenes, extractFrame, cacheKeyForFile
} from './media.mjs';
import { loadTerminology } from './terminology.mjs';

let partsCatalogCache = null;
let modelIndexCache = null;

function loadPartsCatalog() {
  if (partsCatalogCache) return partsCatalogCache;
  const raw = readJson(path.join(REPO_ROOT, 'data', 'parts_catalog.json'), null);
  partsCatalogCache = Array.isArray(raw) ? raw : (raw?.parts || []);
  return partsCatalogCache;
}

function loadModelTokens() {
  if (modelIndexCache) return modelIndexCache;
  const tokens = new Set();
  const files = [
    path.join(REPO_ROOT, 'data', 'parts_model_configurations.json'),
    path.join(REPO_ROOT, 'data', 'model_identity_index.json'),
    path.join(REPO_ROOT, 'data', 'parts_model_variants.json')
  ];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\b(?:MS|FS|HS|BR|BG|TS|TSA|BGE|RE|SE|HL|KM|SP|WP|BT|HE|KA|ER|EA|FSA|RMA|SGA|BGA|KGA|HSE|MSE|CSE)[ _-]?\d{2,4}[A-Z0-9 .-]{0,10}/g)) {
      const base = m[0].replace(/\s+/g, ' ').trim().toUpperCase();
      tokens.add(base.replace(/[ _-]/g, ''));
      const firstToken = base.split(' ')[0];
      tokens.add(firstToken.replace(/[ _-]/g, ''));
    }
  }
  modelIndexCache = tokens;
  return tokens;
}

const WARNING_PATTERN = /waarschuwing|warning|achtung|let op|caution|gevaar|gefahr|danger|veiligheid|safety|bescherm|schutz|protect/i;
const PROTECTED_PATTERN = /©|\(c\)|copyright|bron\s*:|source\s*:|credit|attributie|licentie|licensed under|creative commons|stihl ag|andreas stihl/i;
const STEP_PATTERN = /^(stap|schritt|step|etappe)\s*(\d{1,2})\b[\s:\-–.)]*/i;
const OEM_PATTERN = /\b(\d{4})[\s.\-]?(\d{3})[\s.\-]?(\d{4})\b/g;
const MODEL_PATTERN = /\b(?:MS|FS|HS|BR|BG|TS|TSA|BGE|RE|SE|HL|KM|SP|WP|BT|HE|KA|ER|EA|FSA|RMA|SGA|BGA|KGA|HSE|MSE|CSE)\s?\d{2,4}(?:\s?[A-Z])?(?:[- ]?[A-Z0-9]{1,4})?\b/g;
const TOOL_TERMS = [
  [/schroevendraaier|schraubendreher|screwdriver/i, 'Schroevendraaier'],
  [/bougiesleutel|zündkerzenschlüssel|spark plug wrench/i, 'Bougiesleutel'],
  [/kettingsleutel|kettenschlüssel|chain spanner/i, 'Kettingsleutel'],
  [/combinatiesleutel|kombischlüssel|combination wrench/i, 'Combinatiesleutel'],
  [/tang|zange|pliers/i, 'Tang'],
  [/borstel|bürste|brush/i, 'Schoonmaakborstel'],
  [/doek|tuch|cloth/i, 'Doek'],
  [/schutzhandschuhe|beschermende handschoenen|protective gloves|handschoen/i, 'Beschermende handschoenen'],
  [/schutzbrille|veiligheidsbril|safety glasses/i, 'Veiligheidsbril'],
  [/gehörschutz|gehoorbescherming|hearing protection/i, 'Gehoorbescherming']
];
const TOPIC_RULES = [
  [/zaagketting|kettingsteek|sägekette|kettensteilung|chain pitch|zaagblad|führungsschiene/i, 'saw-chain', 'chain-selection'],
  [/start niet|springt nicht|startprobleem|startproblem|springt niet aan/i, 'troubleshooting', 'troubleshooting'],
  [/schoonmaak|reinigen|clean|pflege|care\s*&\s*clean|vario-?clean/i, 'cleaning', 'cleaning'],
  [/maaidraad|mähfaden|trimcut|maaikop|mähkopf/i, 'mowing-line', 'line-replacement'],
  [/serienummer|serial number|seriennummer|typeplaatje|typen?schild/i, 'machine-identification', 'machine-identification'],
  [/koud starten|warm starten|startprocedure|kaltstart|warmstart|starting procedure/i, 'starting-procedure', 'starting-procedure']
];
const PART_KEYWORDS = [
  [/luchtfilter|luftfilter|air filter/i, 'luchtfilter'],
  [/brandstoffilter|kraftstofffilter|fuel filter/i, 'brandstoffilter'],
  [/bougie|zündkerze|spark plug/i, 'bougie'],
  [/zaagketting|sägekette|saw chain/i, 'zaagketting'],
  [/zaagblad|führungsschiene|guide bar/i, 'zaagblad'],
  [/maaidraad|mähfaden|trimmer line/i, 'maaidraad'],
  [/maaikop|mähkopf|mowing head/i, 'maaikop'],
  [/servicekit|service kit|wartungsset|onderhoudsset/i, 'service kit'],
  [/zaagkettingolie|sägekettenöl|chain oil/i, 'sägekettenöl']
];

function cacheDirFor(fileHash) {
  const dir = dataPath('cache', 'analysis', fileHash);
  ensureDir('cache', 'analysis', fileHash);
  return dir;
}

export async function analyzeProjectMedia(project, { onProgress = () => {}, confirmPaidCalls = false, fetchImpl = fetch } = {}) {
  const sourceFile = project?.source?.file;
  if (!project || !sourceFile || !fs.existsSync(sourceFile)) {
    throw new Error('Geen bronbestand beschikbaar. Lever eerst het bronbestand aan.');
  }
  const settings = loadSettings();
  const fileHash = cacheKeyForFile(sourceFile);
  const workDir = cacheDirFor(fileHash);
  const progress = (stage, pct, detail = '') => onProgress({ stage, progress: pct, detail });

  // Real processing time per sub-phase (seconds); cached results report 0 s.
  const timings = {};
  const clock = (name, startMs, meta = {}) => {
    timings[name] = { seconds: round((Date.now() - startMs) / 1000, 1), ...meta };
  };
  let phaseStart = Date.now();

  progress('probe', 3, 'Bronbestand analyseren');
  const probe = project.source.probe || await probeMedia(sourceFile);
  const duration = probe.duration || 0;
  clock('probe', phaseStart);

  progress('audio', 10, 'Audio voorbereiden');
  let audioWav = null;
  if (probe.has_audio) {
    phaseStart = Date.now();
    audioWav = path.join(workDir, 'audio.wav');
    const audioCached = fs.existsSync(audioWav);
    if (!audioCached) await extractAudioWav(sourceFile, audioWav);
    clock('audio', phaseStart, { reused: audioCached });
  }

  progress('silence', 18, 'Stiltes en scènes detecteren');
  phaseStart = Date.now();
  let silences = [];
  if (probe.has_audio) {
    try {
      silences = await detectSilences(sourceFile, {
        thresholdDb: settings.silenceThresholdDb,
        minSeconds: settings.silenceMinSeconds
      });
    } catch { silences = []; }
  }
  let scenes = [];
  try { scenes = await detectScenes(sourceFile); } catch { scenes = []; }
  clock('silence_scenes', phaseStart);

  progress('transcript', 30, 'Gesproken tekst transcriberen');
  phaseStart = Date.now();
  const transcriptCached = fs.existsSync(path.join(workDir, 'transcript.json'));
  const transcriptResult = await transcribeAudio(project, audioWav, workDir, {
    settings, confirmPaidCalls, fetchImpl, fileHash, probe
  });
  clock('transcript', phaseStart, { reused: transcriptCached, status: transcriptResult.status, provider: transcriptResult.provider || null });

  progress('ocr', 55, 'Instructieteksten in beeld lezen (OCR)');
  phaseStart = Date.now();
  const ocrCacheFile = path.join(workDir, `ocr_v2_${sha256(`${(settings.ocrLanguages?.length ? settings.ocrLanguages : ['eng']).join('+')}|${Number(settings.ocrIntervalSeconds) || 2}|${settings.ocrMinConfidence}`).slice(0, 10)}.json`);
  const ocrCached = fs.existsSync(ocrCacheFile);
  const ocrResult = await ocrVideo(sourceFile, workDir, {
    settings, duration, probe, onProgress: (pct, detail) => progress('ocr', 55 + Math.round(pct * 0.3), detail)
  });
  clock('ocr', phaseStart, { reused: ocrCached, blocks: (ocrResult.blocks || []).length });

  progress('structure', 90, 'Stappen, onderdelen en onzekerheden bepalen');
  phaseStart = Date.now();
  const structured = buildStructuredAnalysis({
    project, probe, duration, transcript: transcriptResult, ocr: ocrResult, scenes, silences, settings
  });
  clock('structure', phaseStart);

  progress('done', 100, 'Analyse klaar');
  return {
    status: 'ANALYZED',
    analyzed_at: nowIso(),
    source_hash: fileHash,
    ...structured,
    timings,
    transcript_status: transcriptResult.status,
    ocr_sampled_interval: ocrResult.sampled_interval || null,
    caches: {
      analysis_hash: sha256(JSON.stringify({ fileHash, settings: pickCacheSettings(settings) })).slice(0, 16),
      transcript: transcriptResult.cache_key || null,
      ocr: ocrResult.cache_key || null
    }
  };
}

function pickCacheSettings(settings) {
  return {
    ocrLanguages: settings.ocrLanguages,
    ocrIntervalSeconds: settings.ocrIntervalSeconds,
    ocrMinConfidence: settings.ocrMinConfidence,
    transcriptionProvider: settings.transcriptionProvider,
    transcribeModel: settings.transcribeModel,
    whisperBinary: settings.whisperBinary,
    whisperModel: settings.whisperModel
  };
}

/**
 * A cached transcript is reusable when it was made by the configured provider.
 * Local Whisper caches store provider "local-whisper" while the setting is
 * "local" (or "local-whisper"); both refer to the same local engine.
 */
export function transcriptCacheMatches(cached, settings = {}) {
  if (!cached) return false;
  const provider = settings.transcriptionProvider || 'local';
  if (cached.provider === provider) return true;
  if (provider === 'local' && cached.provider === 'local-whisper') return true;
  return false;
}

async function transcribeAudio(project, audioWav, workDir, { settings, confirmPaidCalls, fetchImpl, fileHash, probe }) {
  const cacheFile = path.join(workDir, 'transcript.json');
  const cached = readJson(cacheFile, null);
  if (transcriptCacheMatches(cached, settings)) return cached;
  if (!audioWav || !probe.has_audio) {
    return { status: 'NO_AUDIO', provider: 'none', language: null, segments: [], text: '', average_confidence: null };
  }
  let provider = settings.transcriptionProvider || 'local';
  if (provider === 'local') {
    const result = await transcribeLocal(audioWav, workDir, settings);
    if (result.status === 'OK') {
      writeJsonAtomic(cacheFile, result);
      return result;
    }
    // Local model not available: report it, do not invent a transcript.
    return { ...result, segments: [], text: '', average_confidence: null };
  }
  if (provider === 'none') {
    return { status: 'DISABLED', provider: 'none', language: null, segments: [], text: '', average_confidence: null };
  }
  if (provider === 'openai') {
    const estimate = estimateExternalCost(settings, 'transcribe', probe.duration || 0);
    if (settings.confirmExternalCosts && !confirmPaidCalls) {
      return {
        status: 'COST_CONFIRMATION_REQUIRED', provider, language: null, segments: [], text: '', average_confidence: null,
        cost_estimate: estimate
      };
    }
    const apiKey = getSecret('OPENAI_API_KEY');
    if (!apiKey) return { status: 'NO_API_KEY', provider, language: null, segments: [], text: '', average_confidence: null };
    try {
      const result = await transcribeOpenAiCompatible(audioWav, settings, apiKey, fetchImpl);
      writeJsonAtomic(cacheFile, result);
      return result;
    } catch (error) {
      return { status: 'ERROR', provider, error: error.message, language: null, segments: [], text: '', average_confidence: null };
    }
  }
  return { status: 'UNKNOWN_PROVIDER', provider, language: null, segments: [], text: '', average_confidence: null };
}

async function transcribeLocal(audioWav, workDir, settings) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = [];
  if (settings.whisperBinary) candidates.push(settings.whisperBinary);
  if (process.env.WHISPER_BIN) candidates.push(process.env.WHISPER_BIN);
  candidates.push(path.join(dataPath('tools', 'whisper'), `whisper-cli${exe}`));
  candidates.push(path.join(dataPath('tools', 'whisper'), `main${exe}`));
  candidates.push(path.join(REPO_ROOT, 'video-studio', 'bin', `whisper-cli${exe}`));
  candidates.push('whisper-cli', 'whisper');
  if (process.platform === 'win32') candidates.push('whisper-cli.exe', 'whisper.exe', 'main.exe');
  let binary = null;
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
    try {
      const res = await runProcess(candidate, ['--help'], { allowFailure: true, timeoutMs: 5000 });
      if (res.code === 0 || /whisper/i.test(`${res.stdout}${res.stderr}`)) { binary = candidate; break; }
    } catch { /* next */ }
  }
  if (!binary) {
    return { status: 'LOCAL_MODEL_UNAVAILABLE', provider: 'local', language: null, segments: [], text: '', average_confidence: null, note: 'Whisper CLI niet gevonden. Stel whisperBinary en whisperModel in of kies een externe provider.' };
  }
  let model = settings.whisperModel || process.env.WHISPER_MODEL || '';
  if ((!model || !fs.existsSync(model)) && fs.existsSync(dataPath('models'))) {
    const found = fs.readdirSync(dataPath('models')).find((name) => /^ggml-.*\.bin$/i.test(name));
    if (found) model = dataPath('models', found);
  }
  if (!model || !fs.existsSync(model)) {
    return { status: 'LOCAL_MODEL_UNAVAILABLE', provider: 'local', language: null, segments: [], text: '', average_confidence: null, note: 'Whisper-modelbestand niet gevonden. Stel whisperModel in of plaats een ggml-model in de map models van de datamap.' };
  }
  const outPrefix = path.join(workDir, 'whisper');
  // Domain prompt improves recognition of STIHL model and part terminology.
  const prompt = 'STIHL, STIHLDecoder, TrimCut, maaidraad, Mähfaden, maaikop, Mähkopf, luchtfilter, Luftfilter, bougie, Zündkerze, kettingzaag, Motorsäge, zaagketting, Sägekette, artikelnummer, Teilenummer, waarschuwing, draag beschermende handschoenen en een veiligheidsbril.';
  const res = await runProcess(binary, [
    '-m', model, '-f', audioWav, '-oj', '-of', outPrefix, '-l', settings.whisperLanguage || 'auto', '--prompt', prompt
  ], { allowFailure: true, timeoutMs: whisperTimeoutMs(audioWav) });
  if (res.code !== 0) {
    return { status: 'ERROR', provider: 'local', error: (res.stderr || '').slice(-300), language: null, segments: [], text: '', average_confidence: null };
  }
  const json = readJson(`${outPrefix}.json`, null);
  if (!json) return { status: 'ERROR', provider: 'local', error: 'Geen Whisper-uitvoer gevonden.', language: null, segments: [], text: '', average_confidence: null };
  const segments = (json.transcription || json.segments || []).map((seg) => {
    const start = seg.offsets?.from !== undefined ? seg.offsets.from / 1000 : Number(seg.start || 0);
    const end = seg.offsets?.to !== undefined ? seg.offsets.to / 1000 : Number(seg.end || 0);
    const text = normalizeText(seg.text || '');
    const avgLogprob = seg.avg_logprob ?? null;
    const confidence = avgLogprob !== null ? Math.round(Math.min(1, Math.max(0, 1 + avgLogprob)) * 100) : null;
    return { start: round(start), end: round(end), text, confidence, uncertain: confidence !== null && confidence < 55 };
  }).filter((s) => s.text);
  return {
    status: 'OK',
    provider: 'local-whisper',
    language: json.result?.language || json.language || null,
    segments,
    text: segments.map((s) => s.text).join(' '),
    average_confidence: segments.length ? Math.round(segments.reduce((a, s) => a + (s.confidence ?? 70), 0) / segments.length) : null,
    cache_key: 'local-whisper'
  };
}

async function transcribeOpenAiCompatible(audioWav, settings, apiKey, fetchImpl) {
  const base = String(settings.llmBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const buffer = fs.readFileSync(audioWav);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', settings.transcribeModel || 'whisper-1');
  form.append('response_format', 'verbose_json');
  const res = await fetchImpl(`${base}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(10 * 60 * 1000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Transcriptie-provider gaf HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const body = await res.json();
  const rawSegments = Array.isArray(body.segments) ? body.segments : [];
  const segments = rawSegments.map((seg) => {
    const confidence = seg.avg_logprob !== undefined && seg.avg_logprob !== null
      ? Math.round(Math.min(1, Math.max(0, 1 + Number(seg.avg_logprob))) * 100)
      : (seg.confidence !== undefined ? Math.round(Number(seg.confidence)) : null);
    return {
      start: round(Number(seg.start || 0)),
      end: round(Number(seg.end || 0)),
      text: normalizeText(seg.text || ''),
      confidence,
      uncertain: confidence !== null && confidence < 55
    };
  }).filter((s) => s.text);
  const text = normalizeText(body.text || segments.map((s) => s.text).join(' '));
  return {
    status: 'OK',
    provider: 'openai-compatible',
    language: body.language || null,
    segments,
    text,
    average_confidence: segments.length ? Math.round(segments.reduce((a, s) => a + (s.confidence ?? 70), 0) / segments.length) : null,
    cache_key: sha256(settings.transcribeModel || 'whisper-1').slice(0, 12),
    cost_estimate: estimateExternalCost(settings, 'transcribe', 0)
  };
}

async function loadTesseract() {
  try {
    const mod = await import('tesseract.js');
    return mod;
  } catch {
    return null;
  }
}

async function ocrVideo(sourceFile, workDir, { settings, duration, probe, onProgress }) {
  const languages = (settings.ocrLanguages?.length ? settings.ocrLanguages : ['eng']).join('+');
  const interval = Number(settings.ocrIntervalSeconds) || 2;
  const cacheFile = path.join(workDir, `ocr_v2_${sha256(`${languages}|${interval}|${settings.ocrMinConfidence}`).slice(0, 10)}.json`);
  const cached = readJson(cacheFile, null);
  if (cached) {
    onProgress(100, 'OCR uit cache');
    return cached;
  }
  const tesseract = await loadTesseract();
  if (!tesseract) {
    return {
      status: 'OCR_UNAVAILABLE', provider: 'none', blocks: [], frames: 0,
      note: 'tesseract.js is niet geïnstalleerd. Voer npm ci in de repository uit of installeer tesseract.js.'
    };
  }
  const maxFrames = 90;
  const stepSize = Math.max(interval, duration > interval * maxFrames ? duration / maxFrames : interval);
  const times = [];
  for (let t = Math.min(0.6, duration / 2); t < duration; t += stepSize) times.push(round(t, 2));
  if (times.length === 0) times.push(0);

  const tessdata = ensureDir('cache', 'tessdata');
  let worker;
  try {
    worker = await tesseract.createWorker(languages, 1, {
      logger: () => {},
      cachePath: tessdata,
      errorHandler: () => {}
    });
  } catch (error) {
    return { status: 'OCR_ERROR', provider: 'tesseract.js', error: error.message, blocks: [], frames: 0 };
  }
  const frameWidth = 1280;
  const frameHeight = probe.width && probe.height ? Math.round(frameWidth * (probe.height / probe.width)) : 720;
  const entries = [];
  const frames = [];
  try {
    let processed = 0;
    for (const t of times) {
      const framePath = path.join(workDir, `ocr_frame_${String(Math.round(t * 100)).padStart(6, '0')}.jpg`);
      if (!fs.existsSync(framePath)) await extractFrame(sourceFile, t, framePath, { width: frameWidth });
      let data;
      try {
        const result = await worker.recognize(framePath, {}, { blocks: true, text: true });
        data = result.data;
      } catch {
        processed += 1;
        continue;
      }
      const frameBlocks = [];
      for (const block of data.blocks || []) {
        for (const para of block.paragraphs || []) {
          const lines = (para.lines || []).filter((line) => normalizeText(line.text).length >= 3);
          const groups = groupOcrLinesByProximity(lines);
          for (const group of groups) {
            const text = normalizeText(group.map((l) => l.text).join(' '));
            if (text.length < 3) continue;
            const boxes = group.map((l) => l.bbox).filter(Boolean);
            const bbox = boxes.length ? unionBoxes(boxes) : (para.bbox || block.bbox || null);
            const confValues = group.map((l) => Number(l.confidence)).filter((v) => Number.isFinite(v));
            const confidence = Math.round(confValues.length ? Math.min(...confValues) : (para.confidence ?? block.confidence ?? data.confidence ?? 0));
            frameBlocks.push({ text, confidence, bbox: bbox || null });
          }
        }
      }
      frames.push({ time: t, blocks: frameBlocks });
      for (const b of frameBlocks) {
        const key = normalizeKey(b.text);
        if (!key) continue;
        const isWarning = WARNING_PATTERN.test(b.text);
        const isProtected = PROTECTED_PATTERN.test(b.text);
        const existing = entries.find((e) => e._key === key && Math.abs(e._lastTime - t) <= stepSize * 1.6 + 0.5);
        if (existing) {
          existing._lastTime = t;
          existing.end = round(t + stepSize, 2);
          existing.frames += 1;
          existing.confidence = Math.round((existing.confidence + b.confidence) / 2);
          if (b.confidence > existing.best_confidence) {
            existing.best_confidence = b.confidence;
            existing.bbox_px = b.bbox;
          }
        } else {
          entries.push({
            _key: key,
            _lastTime: t,
            start: t,
            end: round(t + stepSize, 2),
            text: b.text,
            confidence: b.confidence,
            best_confidence: b.confidence,
            frames: 1,
            bbox_px: b.bbox,
            frame_width: frameWidth,
            frame_height: frameHeight,
            is_warning: isWarning,
            protected: isProtected,
            is_instruction: !isWarning && !isProtected && b.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 5,
            uncertain: b.confidence < settings.ocrMinConfidence
          });
        }
      }
      processed += 1;
      onProgress(Math.round((processed / times.length) * 100), `OCR frame ${processed}/${times.length}`);
    }
  } finally {
    try { await worker.terminate(); } catch { /* ignore */ }
  }
  const blocks = entries.map((e) => {
    const { _key, _lastTime, best_confidence, bbox_px, frame_width, frame_height, ...rest } = e;
    const bbox_norm = bbox_px ? {
      x0: round(bbox_px.x0 / frame_width, 4),
      y0: round(bbox_px.y0 / frame_height, 4),
      x1: round(bbox_px.x1 / frame_width, 4),
      y1: round(bbox_px.y1 / frame_height, 4)
    } : null;
    return { ...rest, bbox_norm };
  }).sort((a, b) => a.start - b.start);
  const result = {
    status: 'OK',
    provider: 'tesseract.js',
    languages: settings.ocrLanguages,
    frames: frames.length,
    sampled_interval: round(stepSize, 2),
    blocks,
    cache_key: sha256(cacheFile).slice(0, 12)
  };
  writeJsonAtomic(cacheFile, result);
  return result;
}

/**
 * Group OCR lines only when they are vertically adjacent. Tesseract sometimes
 * groups a distant title and bottom caption into one paragraph; covering that
 * merged box would hide the whole frame (and the title would leak into the
 * step text). Kept as a pure helper for the tests.
 */
/**
 * Tesseract returns low-confidence noise on busy frames. Only blocks at or
 * above the configured ocrMinConfidence may become steps or replace text.
 */
export function ocrBlockIsReliable(block, minConfidence = 75) {
  const conf = Number(block?.confidence);
  const min = Number.isFinite(Number(minConfidence)) ? Number(minConfidence) : 75;
  return Number.isFinite(conf) && conf >= min;
}

/**
 * Whisper runs on CPU, so long videos need more than a fixed 30 minutes.
 * Scale the timeout with the WAV duration (16 kHz mono s16le = 32000 bytes/s).
 */
export function whisperTimeoutMs(audioWav) {
  let seconds = 0;
  try {
    seconds = Math.max(0, fs.statSync(audioWav).size - 44) / 32000;
  } catch { seconds = 0; }
  return Math.min(6 * 60 * 60 * 1000, Math.max(30 * 60 * 1000, Math.ceil(seconds * 15) * 1000));
}

/** Defaults for bundling speech transcript segments into logical steps. */
export const TRANSCRIPT_STEP_DEFAULTS = Object.freeze({
  softDurationSeconds: 34,
  maxDurationSeconds: 45,
  hardMaxDurationSeconds: 60,
  maxChars: 320,
  hardMaxChars: 460,
  minDurationSeconds: 5,
  minChars: 32,
  pauseBreakSeconds: 1.2,
  maxStepsPer36Seconds: 36,
  minMaxSteps: 12
});

const SENTENCE_END_RE = /[.!?]["')\]]*\s*$/;
const SENTENCE_START_RE = /^[\p{Lu}\p{N}"'(]/u;

function stripStepNumberPrefix(text) {
  return normalizeText(text).replace(/^(stap|schritt|step|etappe)\s*\d{1,2}\s*[:.\-–)]*\s*/i, '');
}

/** Concise on-screen title from the first sentence of a step text. */
export function conciseStepTitle(text) {
  const clean = stripStepNumberPrefix(text);
  if (!clean) return '';
  const sentences = clean.split(/(?<=[.!?])\s+/u).filter(Boolean);
  // Prefer the first sentence that starts as a proper sentence; a step can
  // start mid-sentence when the previous step ended at the maximum length.
  const sentence = sentences.find((s) => /^[\p{Lu}\p{N}]/u.test(s) && s.replace(/[^\p{L}\p{N}]/gu, '').length >= 12)
    || sentences[0] || clean;
  let title = sentence.replace(/^[\s,;:.!?\-–)]+/u, '').replace(/[\s,;:.\-–]+$/u, '');
  if (title.length > 72) {
    const cut = title.slice(0, 71);
    const at = cut.lastIndexOf(' ');
    title = `${(at > 30 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–]+$/u, '')}…`;
  }
  return title ? title.charAt(0).toUpperCase() + title.slice(1) : '';
}

/**
 * Bundle speech transcript segments into coherent instruction steps.
 *
 * One sentence is not one step: segments are merged until a sentence is
 * finished at a pause or after the soft duration, until the maximum step size
 * is reached, or until a safety warning starts or ends. Warnings stay verbatim
 * and are kept in their own step where possible. Tiny fragments are merged into
 * a neighbour, and very long videos are capped to a sensible step count. Pure
 * and deterministic (no I/O); used by buildStructuredAnalysis and the tests.
 */
export function groupTranscriptIntoSteps(segments = [], options = {}) {
  const cfg = { ...TRANSCRIPT_STEP_DEFAULTS, ...options };
  const list = (Array.isArray(segments) ? segments : [])
    .filter((s) => s && normalizeText(s.text))
    .map((s) => {
      const start = Math.max(0, Number(s.start) || 0);
      const end = Math.max(start, Number(s.end) || start);
      return {
        start,
        end,
        text: normalizeText(s.text),
        confidence: Number.isFinite(Number(s.confidence)) ? Number(s.confidence) : null,
        uncertain: Boolean(s.uncertain)
      };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (!list.length) return [];

  const hasWarning = (seg) => WARNING_PATTERN.test(seg.text);
  const bundleInfo = (arr) => {
    const first = arr[0];
    const last = arr[arr.length - 1];
    let warningOpen = false;
    let isWarning = false;
    for (const seg of arr) {
      if (hasWarning(seg)) {
        isWarning = true;
        warningOpen = !SENTENCE_END_RE.test(seg.text);
      } else if (warningOpen && SENTENCE_END_RE.test(seg.text)) {
        warningOpen = false;
      }
    }
    return {
      start: first.start,
      end: last.end,
      duration: last.end - first.start,
      chars: arr.reduce((sum, s) => sum + s.text.length + 1, 0) - 1,
      endsSentence: SENTENCE_END_RE.test(last.text),
      isWarning,
      warningOpen
    };
  };

  const bundles = [];
  let cur = [];
  for (const seg of list) {
    if (!cur.length) { cur = [seg]; continue; }
    const info = bundleInfo(cur);
    const gap = seg.start - info.end;
    const segIsWarning = hasWarning(seg);
    const startsSentence = SENTENCE_START_RE.test(seg.text);
    const nextDuration = seg.end - info.start;
    const nextChars = info.chars + 1 + seg.text.length;
    let breakBefore = false;

    if (info.endsSentence) {
      if (gap >= cfg.pauseBreakSeconds) breakBefore = true;
      else if (segIsWarning) breakBefore = true;
      else if (info.duration >= cfg.softDurationSeconds && (startsSentence || gap >= 0.25)) breakBefore = true;
    }
    // A completed safety warning stays in its own step where possible.
    if (!breakBefore && info.isWarning && info.endsSentence && !info.warningOpen) breakBefore = true;
    // Never split a sentence while a warning is still being spoken.
    if (!breakBefore && !info.warningOpen) {
      if (nextDuration > cfg.maxDurationSeconds || nextChars > cfg.maxChars) breakBefore = true;
    }
    if (!breakBefore && info.warningOpen && info.endsSentence && nextDuration > cfg.hardMaxDurationSeconds) breakBefore = true;

    if (breakBefore) { bundles.push(cur); cur = [seg]; } else cur.push(seg);
  }
  if (cur.length) bundles.push(cur);

  const mergeSteps = (a, b) => {
    const text = `${a.text} ${b.text}`.trim();
    const hasConfidence = a.confidence !== null && b.confidence !== null;
    const confidence = hasConfidence
      ? Math.round((a.confidence * a.text.length + b.confidence * b.text.length) / Math.max(1, a.text.length + b.text.length))
      : (a.confidence ?? b.confidence ?? null);
    return {
      number: a.number,
      start: a.start,
      end: b.end,
      title: conciseStepTitle(text),
      text,
      source: 'transcript',
      confidence,
      uncertain: Boolean(a.uncertain || b.uncertain),
      _warning: Boolean(a._warning || b._warning),
      _duration: b.end - a.start,
      _chars: text.length
    };
  };
  const canCombine = (a, b) => (b.end - a.start) <= cfg.hardMaxDurationSeconds
    && (a._chars + 1 + b._chars) <= cfg.hardMaxChars;

  let steps = bundles.map((arr, idx) => {
    const text = arr.map((s) => s.text).join(' ');
    const confs = arr.map((s) => Number(s.confidence)).filter((v) => Number.isFinite(v));
    const confidence = confs.length ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length) : null;
    return {
      number: idx + 1,
      start: arr[0].start,
      end: arr[arr.length - 1].end,
      title: conciseStepTitle(text),
      text,
      source: 'transcript',
      confidence,
      uncertain: arr.some((s) => s.uncertain),
      _warning: arr.some((s) => hasWarning(s)),
      _duration: arr[arr.length - 1].end - arr[0].start,
      _chars: text.length
    };
  });

  // Merge tiny fragments into a neighbour so no single "yes" or "to saw." remains a step.
  let merged = true;
  while (merged && steps.length > 1) {
    merged = false;
    for (let i = 0; i < steps.length; i += 1) {
      const s = steps[i];
      if (s._duration >= cfg.minDurationSeconds && s._chars >= cfg.minChars) continue;
      const prev = steps[i - 1];
      const next = steps[i + 1];
      if (prev && canCombine(prev, s)) {
        steps.splice(i - 1, 2, mergeSteps(prev, s));
        merged = true;
        break;
      }
      if (next && canCombine(s, next)) {
        steps.splice(i, 2, mergeSteps(s, next));
        merged = true;
        break;
      }
    }
  }

  // Cap very long videos to a sensible number of steps by merging the smallest neighbours.
  const totalDuration = Number(options.totalDuration) > 0
    ? Number(options.totalDuration)
    : Math.max(...steps.map((s) => s.end), 0);
  const maxSteps = Number(options.maxSteps) > 0
    ? Number(options.maxSteps)
    : Math.max(cfg.minMaxSteps, Math.ceil(totalDuration / cfg.maxStepsPer36Seconds));
  while (steps.length > maxSteps) {
    let bestIdx = -1;
    let bestCost = Infinity;
    for (let i = 0; i < steps.length - 1; i += 1) {
      const a = steps[i];
      const b = steps[i + 1];
      if (!canCombine(a, b)) continue;
      const cost = (b.end - a.start) + (a._chars + b._chars) * 0.04 + ((a._warning || b._warning) ? 20 : 0);
      if (cost < bestCost) { bestCost = cost; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    steps.splice(bestIdx, 2, mergeSteps(steps[bestIdx], steps[bestIdx + 1]));
  }

  steps.sort((a, b) => a.start - b.start);
  let lastEnd = 0;
  return steps.map((s, idx) => {
    const start = Math.max(round(s.start), lastEnd);
    const end = Math.max(round(s.end), start);
    lastEnd = end;
    return {
      number: idx + 1,
      start,
      end,
      title: s.title,
      text: s.text,
      source: 'transcript',
      confidence: s.confidence ?? null,
      uncertain: Boolean(s.uncertain)
    };
  });
}

export function groupOcrLinesByProximity(lines = []) {
  const groups = [];
  let current = [];
  for (const line of lines) {
    if (current.length) {
      const prev = current[current.length - 1]?.bbox;
      const cur = line?.bbox;
      if (prev && cur) {
        const height = Math.max(1, prev.y1 - prev.y0, cur.y1 - cur.y0);
        const gap = cur.y0 - prev.y1;
        const horizontalOverlap = Math.min(prev.x1, cur.x1) - Math.max(prev.x0, cur.x0);
        if (gap > height * 1.2 || horizontalOverlap < -height * 2) {
          groups.push(current);
          current = [];
        }
      }
    }
    current.push(line);
  }
  if (current.length) groups.push(current);
  return groups;
}

function unionBoxes(boxes) {
  if (!boxes.length) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1))
  };
}

function normalizeKey(text) {
  return normalizeText(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function buildStructuredAnalysis({ project, probe, duration, transcript, ocr, scenes, silences, settings }) {
  const blocks = ocr.blocks || [];
  const minOcrConfidence = Number.isFinite(Number(settings.ocrMinConfidence)) ? Number(settings.ocrMinConfidence) : 75;
  const reliableBlocks = blocks.filter((b) => ocrBlockIsReliable(b, minOcrConfidence));
  const transcriptSegments = (transcript.segments || []).map((seg) => ({
    ...seg,
    uncertain: seg.uncertain || (seg.confidence !== null && seg.confidence < 55)
  }));
  const allText = [
    project.title || '',
    transcript.text || '',
    ...reliableBlocks.map((b) => b.text)
  ].join('\n');

  const uncertainties = [];
  for (const seg of transcriptSegments) {
    if (seg.uncertain) uncertainties.push({ type: 'TRANSCRIPT_LOW_CONFIDENCE', start: seg.start, end: seg.end, text: seg.text, message: `Lage transcriptiezekerheid (${seg.confidence ?? '?'}%). Controleer de tekst.` });
  }
  for (const block of blocks) {
    if (block.uncertain) uncertainties.push({ type: 'OCR_LOW_CONFIDENCE', start: block.start, end: block.end, text: block.text, message: `Lage OCR-zekerheid (${block.confidence}%). Controleer de tekst in beeld.` });
  }
  if (transcript.status && transcript.status !== 'OK') {
    uncertainties.push({ type: 'TRANSCRIPT_STATUS', message: transcript.note || `Transcriptie niet uitgevoerd: ${transcript.status}.`, status: transcript.status, language: transcript.language || null });
  }
  if (ocr.status !== 'OK') {
    uncertainties.push({ type: 'OCR_STATUS', message: ocr.note || `OCR niet uitgevoerd: ${ocr.status}.`, status: ocr.status });
  }

  // Steps: step-prefixed OCR blocks first, then other instruction blocks.
  const steps = [];
  const dedupe = new Map();
  const pushStep = ({ start, end, title, text, source, confidence, number = null, uncertain = false }) => {
    const cleanTitle = normalizeText(title);
    if (!cleanTitle) return;
    const key = cleanTitle.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (dedupe.has(key)) {
      const existing = dedupe.get(key);
      existing.end = Math.max(existing.end, end);
      return;
    }
    const step = {
      number: number || steps.length + 1,
      start: round(start),
      end: round(end),
      title: cleanTitle,
      text: cleanTitle,
      source,
      confidence: confidence ?? null,
      uncertain
    };
    dedupe.set(key, step);
    steps.push(step);
  };
  const orderedBlocks = [...blocks].sort((a, b) => a.start - b.start);
  for (const block of orderedBlocks) {
    if (!block.is_instruction || block.protected || !ocrBlockIsReliable(block, minOcrConfidence)) continue;
    const match = block.text.match(STEP_PATTERN);
    if (match) {
      const rest = block.text.replace(STEP_PATTERN, '').trim();
      pushStep({
        start: block.start, end: block.end,
        title: rest || block.text,
        // Store the description without the "Stap N:" prefix: the brand step
        // bar adds the step number itself, so keeping the prefix would show it
        // twice (and the TTS would read "Stap 1" aloud).
        text: rest || block.text,
        source: 'ocr-step',
        confidence: block.confidence,
        number: Number(match[2]) || null,
        uncertain: block.uncertain
      });
    }
  }
  if (steps.length === 0) {
    for (const block of orderedBlocks) {
      if (!block.is_instruction || block.protected || !ocrBlockIsReliable(block, minOcrConfidence)) continue;
      pushStep({ start: block.start, end: block.end, title: block.text, text: block.text, source: 'ocr', confidence: block.confidence, uncertain: block.uncertain });
    }
  }
  if (steps.length === 0 && transcriptSegments.length > 0) {
    // Bundle sentences into coherent maintenance steps instead of one step per
    // spoken fragment (see groupTranscriptIntoSteps).
    for (const grouped of groupTranscriptIntoSteps(transcriptSegments, { totalDuration: duration })) {
      steps.push({ ...grouped, number: steps.length + 1 });
    }
  }
  if (steps.length === 0) {
    steps.push({
      number: 1,
      start: 0,
      end: round(duration || 1),
      title: project.title || 'Instructie',
      text: project.title || 'Instructie',
      source: 'fallback',
      confidence: null,
      uncertain: true
    });
    uncertainties.push({ type: 'NO_STEPS_DETECTED', message: 'Geen stappen gevonden in spraak of beeld. Pas de stappen handmatig aan voor het renderen.' });
  }
  steps.sort((a, b) => a.start - b.start);
  steps.forEach((step, idx) => { step.number = idx + 1; });

  // On-screen text replacement candidates: instruction blocks, never warnings,
  // never protected attribution or copyright text.
  const onscreen = blocks.map((b) => ({
    ...b,
    replaceable: Boolean(b.is_instruction && !b.is_warning && !b.protected && b.bbox_norm && ocrBlockIsReliable(b, minOcrConfidence)),
    reason: b.is_warning ? 'SAFETY_WARNING_PRESERVED' : (b.protected ? 'ATTRIBUTION_PRESERVED' : null)
  }));

  // Models
  const modelSet = new Map();
  const knownModels = loadModelTokens();
  for (const m of allText.matchAll(MODEL_PATTERN)) {
    const token = m[0].replace(/\s+/g, ' ').trim().toUpperCase();
    if (!modelSet.has(token)) {
      modelSet.set(token, {
        model: token,
        verified_in_model_index: knownModels.has(token.replace(/[ _-]/g, '')) || knownModels.has(token.split(' ')[0].replace(/[ _-]/g, '')),
        occurrences: 0
      });
    }
    modelSet.get(token).occurrences += 1;
  }
  const models = [...modelSet.values()];

  // OEM numbers and verified catalog identities.
  const parts = [];
  const oemNumbers = [];
  const seenOem = new Set();
  for (const m of allText.matchAll(OEM_PATTERN)) {
    const normalized = `${m[1]}${m[2]}${m[3]}`;
    if (seenOem.has(normalized)) continue;
    seenOem.add(normalized);
    const part = findCatalogPart(normalized);
    const entry = { part_number: normalized, display: `${m[1]} ${m[2]} ${m[3]}`, catalog_verified: Boolean(part), name: part?.part_name_normalized || part?.part_name || null, name_de: part?.part_name_de || null };
    oemNumbers.push(entry);
    if (part) {
      if (!parts.some((p) => p.part_number === normalized)) {
        parts.push({
          part_number: normalized,
          name: part.part_name_normalized || part.part_name,
          name_de: part.part_name_de || part.part_name,
          catalog_verified: true,
          detected_in: 'oem-number'
        });
      }
    } else {
      uncertainties.push({ type: 'UNVERIFIED_OEM_NUMBER', message: `OEM-nummer ${entry.display} staat niet in de bestaande STIHLDecoder-onderdelenindex. Controleer het nummer.` });
    }
  }
  const suggestedParts = [];
  for (const [pattern, keyword] of PART_KEYWORDS) {
    if (!pattern.test(allText)) continue;
    if (suggestedParts.some((s) => s.keyword === keyword)) continue;
    const part = findCatalogPartByKeyword(keyword);
    suggestedParts.push({
      keyword,
      part_number: parts.some((p) => normalizeText(p.name).toLowerCase().includes(keyword)) ? null : null,
      candidate_part_number: part?.part_number || null,
      candidate_name: part?.part_name_normalized || part?.part_name || null,
      catalog_verified: Boolean(part),
      note: 'Product gevonden op trefwoord. Koppel dit onderdeel in de stap Producten voordat productlinks worden gegenereerd.'
    });
  }

  // Tools
  const tools = [];
  for (const [pattern, label] of TOOL_TERMS) {
    if (pattern.test(allText) && !tools.includes(label)) tools.push(label);
  }

  // Warnings (always preserved). OCR warnings with very low confidence or
  // garbled characters are skipped when a clean spoken warning exists, so a
  // corrupted OCR string never replaces the real safety instruction.
  const warnings = [];
  const warningBlocks = onscreen.filter((b) => b.is_warning);
  const transcriptWarnings = transcriptSegments.filter((seg) => WARNING_PATTERN.test(seg.text));
  const isCorruptWarning = (text, confidence) => /\|/.test(String(text || ''))
    || /[a-zà-ÿ]{2}\d[a-zà-ÿ]/i.test(String(text || ''))
    || (Number.isFinite(Number(confidence)) && Number(confidence) < settings.ocrMinConfidence);
  for (const block of warningBlocks) {
    const corrupt = isCorruptWarning(block.text, block.confidence);
    if (corrupt && transcriptWarnings.length > 0) continue;
    if (!warnings.some((w) => normalizeKey(w.text) === normalizeKey(block.text))) {
      warnings.push({ text: block.text, start: block.start, end: block.end, source: 'ocr', confidence: block.confidence, uncertain: corrupt });
    }
  }
  for (const seg of transcriptWarnings) {
    if (!warnings.some((w) => normalizeKey(w.text) === normalizeKey(seg.text) || normalizeKey(w.text).includes(normalizeKey(seg.text)) || normalizeKey(seg.text).includes(normalizeKey(w.text)))) {
      warnings.push({ text: seg.text, start: seg.start, end: seg.end, source: 'transcript', uncertain: Boolean(seg.uncertain) });
    }
  }
  // A corrupted OCR warning that was replaced by a clean spoken warning must
  // not leave a "check the text" uncertainty behind: it is not used anywhere.
  const ignoredWarningKeys = new Set(warningBlocks
    .filter((b) => !warnings.some((w) => w.source === 'ocr' && normalizeKey(w.text) === normalizeKey(b.text)))
    .map((b) => normalizeKey(b.text)));
  for (let i = uncertainties.length - 1; i >= 0; i -= 1) {
    const u = uncertainties[i];
    if (u.type === 'OCR_LOW_CONFIDENCE' && ignoredWarningKeys.has(normalizeKey(u.text || ''))) uncertainties.splice(i, 1);
  }

  // Topics + maintenance action
  let topic = 'general';
  let maintenanceAction = null;
  for (const [pattern, topicId, action] of TOPIC_RULES) {
    if (pattern.test(allText)) { topic = topicId; maintenanceAction = action; break; }
  }

  // Focus point for vertical repositioning, based on detected on-screen
  // instruction regions; falls back to the horizontal center.
  const boxes = onscreen.filter((b) => b.bbox_norm && b.is_instruction && !b.is_warning && ocrBlockIsReliable(b, minOcrConfidence)).map((b) => b.bbox_norm);
  let focusX = null;
  let repositioning;
  if (boxes.length > 0) {
    const avgCenter = boxes.reduce((sum, b) => sum + (b.x0 + b.x1) / 2, 0) / boxes.length;
    focusX = round(Math.min(0.9, Math.max(0.1, avgCenter)), 3);
    repositioning = { method: 'OCR_REGION_CENTER', focus_x: focusX, sampled_blocks: boxes.length };
  } else {
    focusX = 0.5;
    repositioning = { method: 'CENTER_FALLBACK', focus_x: 0.5, sampled_blocks: 0 };
  }

  return {
    duration: round(duration),
    probe,
    language_detected: transcript.language || null,
    transcript: transcriptSegments,
    transcript_text: transcript.text || '',
    onscreen,
    steps,
    models,
    parts,
    suggested_parts: suggestedParts,
    oem_numbers: oemNumbers,
    tools,
    warnings,
    topic,
    maintenance_action: maintenanceAction,
    silences,
    scenes,
    focus_x: focusX,
    repositioning,
    uncertainties
  };
}

function findCatalogPart(partNumber) {
  const catalog = loadPartsCatalog();
  return catalog.find((p) => p.part_number === partNumber) || null;
}

function findCatalogPartByKeyword(keyword) {
  const catalog = loadPartsCatalog();
  const needle = String(keyword).toLowerCase();
  const candidates = catalog.filter((p) => {
    const name = `${p.part_name_normalized || ''} ${p.part_name || ''}`.toLowerCase();
    return name.includes(needle) && name.length <= needle.length + 45
      && !/no longer available|no lomger available/.test(name);
  });
  candidates.sort((a, b) => {
    const an = `${a.part_name_normalized || ''}`.toLowerCase().trim() === needle ? 0 : 1;
    const bn = `${b.part_name_normalized || ''}`.toLowerCase().trim() === needle ? 0 : 1;
    return an - bn;
  });
  return candidates[0] || null;
}

export function buildSearchSnippet(text, length = 60) {
  return normalizeText(text).slice(0, length);
}
