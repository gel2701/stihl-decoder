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

  progress('probe', 3, 'Bronbestand analyseren');
  const probe = project.source.probe || await probeMedia(sourceFile);
  const duration = probe.duration || 0;

  progress('audio', 10, 'Audio voorbereiden');
  let audioWav = null;
  if (probe.has_audio) {
    audioWav = path.join(workDir, 'audio.wav');
    if (!fs.existsSync(audioWav)) await extractAudioWav(sourceFile, audioWav);
  }

  progress('silence', 18, 'Stiltes en scènes detecteren');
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

  progress('transcript', 30, 'Gesproken tekst transcriberen');
  const transcriptResult = await transcribeAudio(project, audioWav, workDir, {
    settings, confirmPaidCalls, fetchImpl, fileHash, probe
  });

  progress('ocr', 55, 'Instructieteksten in beeld lezen (OCR)');
  const ocrResult = await ocrVideo(sourceFile, workDir, {
    settings, duration, probe, onProgress: (pct, detail) => progress('ocr', 55 + Math.round(pct * 0.3), detail)
  });

  progress('structure', 90, 'Stappen, onderdelen en onzekerheden bepalen');
  const structured = buildStructuredAnalysis({
    project, probe, duration, transcript: transcriptResult, ocr: ocrResult, scenes, silences, settings
  });

  progress('done', 100, 'Analyse klaar');
  return {
    status: 'ANALYZED',
    analyzed_at: nowIso(),
    source_hash: fileHash,
    ...structured,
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

async function transcribeAudio(project, audioWav, workDir, { settings, confirmPaidCalls, fetchImpl, fileHash, probe }) {
  const cacheFile = path.join(workDir, 'transcript.json');
  const cached = readJson(cacheFile, null);
  if (cached && cached.provider === settings.transcriptionProvider) return cached;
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
  ], { allowFailure: true, timeoutMs: 30 * 60 * 1000 });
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
  const transcriptSegments = (transcript.segments || []).map((seg) => ({
    ...seg,
    uncertain: seg.uncertain || (seg.confidence !== null && seg.confidence < 55)
  }));
  const allText = [
    project.title || '',
    transcript.text || '',
    ...blocks.map((b) => b.text)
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
    if (!block.is_instruction || block.protected) continue;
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
      if (!block.is_instruction || block.protected) continue;
      pushStep({ start: block.start, end: block.end, title: block.text, text: block.text, source: 'ocr', confidence: block.confidence, uncertain: block.uncertain });
    }
  }
  if (steps.length === 0 && transcriptSegments.length > 0) {
    let current = null;
    for (const seg of transcriptSegments) {
      if (!current || (seg.end - current.start) > 8 || current.title.length > 70) {
        if (current) steps.push(current);
        current = {
          number: steps.length + 1,
          start: round(seg.start),
          end: round(seg.end),
          title: seg.text.slice(0, 80),
          text: seg.text,
          source: 'transcript',
          confidence: seg.confidence,
          uncertain: seg.uncertain
        };
      } else {
        current.end = round(seg.end);
        if (current.text.length < 160) current.text = `${current.text} ${seg.text}`.trim();
      }
    }
    if (current) steps.push(current);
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
    replaceable: Boolean(b.is_instruction && !b.is_warning && !b.protected && b.bbox_norm),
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
  const boxes = onscreen.filter((b) => b.bbox_norm && b.is_instruction && !b.is_warning).map((b) => b.bbox_norm);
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
