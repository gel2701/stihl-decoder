/**
 * Voice-over and audio.
 *
 * Modes: keep original audio, local TTS (Piper or Windows SAPI voices, no
 * external costs), external TTS through a configurable OpenAI-compatible
 * speech endpoint (stock voices only — no voice cloning), import a manually
 * recorded audio file, or no voice-over (instruction text only).
 *
 * TTS narration is generated per instruction step and placed at the moment the
 * step appears in the edited video, so the voice-over stays synchronized with
 * the pictures. External TTS costs are estimated before the call. A manually
 * supplied or self-made music file can be mixed at low volume with confirmed
 * rights.
 */
import fs from 'node:fs';
import path from 'node:path';
import { round, normalizeText, nowIso, sha256 } from './util.mjs';
import { runProcess } from './util.mjs';
import { loadSettings, getSecret, estimateExternalCost } from './settings.mjs';
import { projectFile, updateProject } from './projects.mjs';
import { probeMedia, ffprobeJson, runFfmpeg } from './media.mjs';
import { dataPath, ensureDir } from './paths.mjs';
import { translateUnit, normalizeSourceLanguage } from './translate.mjs';

const LOCAL_TTS_PROVIDERS = new Set(['piper', 'windows-sapi']);
const EXTERNAL_TTS_PROVIDERS = new Set(['openai', 'openai-compatible']);

export function stripStepPrefix(text) {
  return normalizeText(text).replace(/^(stap|schritt|step|etappe)\s*\d{1,2}\s*[:.\-–)]*\s*/i, '');
}

const FILLER_CLAUSE_RE = /^(?:okay|ok|oké|alright|all right|there we go|here we go|we're good|we are good|good stuff|daar gaan we|we zijn ok(?:é|e)|we zijn goed|los geht'?s|wir sind gut|alles gut|so|now|nu|ja|nee|right)[.!,\s-]*$/i;
const LEADING_FILLER_RE = /^(?:alright|all right|okay|ok|well)[\s,.:-]+/i;

/**
 * Clean narration text for TTS: strip filler clauses, collapse repeated
 * phrases and guarantee closing punctuation. This makes the voice-over more
 * natural and easier to understand without changing technical content.
 */
export function cleanNarrationText(text) {
  let out = normalizeText(stripStepPrefix(text || ''));
  out = out.replace(/^[\s,;:.!?\-–)]+/u, '');
  // Collapse immediately repeated phrases ("we zijn oké, we zijn oké").
  for (let i = 0; i < 6; i += 1) {
    const next = out.replace(/(?<![\p{L}\p{N}])([\p{L}'’]+(?:\s+[\p{L}'’]+){1,5})(?:[\s,;]+)\1(?![\p{L}\p{N}])/giu, '$1');
    if (next === out) break;
    out = next;
  }
  // Split on sentence punctuation or a comma followed by a letter (so
  // decimals such as "1,5 mm" stay intact), then drop filler and duplicates.
  const chunks = out.split(/(?<=[.!?])\s+|,\s+(?=[\p{L}])/iu)
    .map((part) => part.replace(LEADING_FILLER_RE, '').trim())
    .filter(Boolean);
  const seen = new Set();
  const kept = [];
  for (const chunk of chunks) {
    const core = chunk.replace(/[.!?]+$/u, '').trim();
    if (!core || FILLER_CLAUSE_RE.test(core)) continue;
    const key = core.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(core);
  }
  out = kept.join('. ').replace(/\.{2,}/g, '.').trim();
  out = out.replace(/^[,;:\s\-–]+/u, '').replace(/\s+([,.!?])/g, '$1').replace(/,\s*,/g, ',');
  out = out.replace(/(^|[.!?]\s+)(\p{Ll})/gu, (m, prefix, letter) => prefix + letter.toUpperCase());
  if (out && !/[.!?]$/.test(out)) out += '.';
  return out;
}

function effectiveProvider(project, settings = loadSettings()) {
  const chosen = project?.options?.voice?.ttsProvider || settings.ttsProvider || 'none';
  return LOCAL_TTS_PROVIDERS.has(chosen) || EXTERNAL_TTS_PROVIDERS.has(chosen) ? chosen : 'none';
}

export function speakableText(project, lang) {
  const translation = project.translations?.[lang];
  if (translation?.steps?.length) {
    return translation.steps.map((s) => stripStepPrefix(s.text || s.title)).filter(Boolean).join('. ');
  }
  return (project.analysis?.steps || []).map((s) => stripStepPrefix(s.text || s.title)).filter(Boolean).join('. ');
}

export function voiceCostPreview(project, settings = loadSettings()) {
  const mode = project.options?.voice?.mode || 'none';
  if (mode !== 'tts') return { mode, estimated_usd: 0, note: 'Geen externe voice-overkosten.' };
  const provider = effectiveProvider(project, settings);
  if (LOCAL_TTS_PROVIDERS.has(provider)) {
    return { mode, provider, estimated_usd: 0, note: 'Lokale TTS-stem; geen externe kosten.' };
  }
  const langs = (project.options.languages || ['nl']).filter((l) => l !== 'original');
  const chars = langs.reduce((sum, lang) => sum + speakableText(project, lang).length, 0);
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(String(settings.llmBaseUrl || ''));
  if (isLocal) return { mode, provider, estimated_usd: 0, characters: chars, note: 'Lokale TTS-provider; geen externe kosten.' };
  return { mode, provider, estimated_usd: 0, characters: chars, ...estimateExternalCost(settings, 'tts', chars) };
}

/* ------------------------------ Local engines ------------------------------ */

function exe(name) {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function piperCandidates(settings) {
  return [
    settings.piperBinary,
    process.env.PIPER_BIN,
    dataPath('tools', 'piper-venv', 'Scripts', exe('piper')),
    dataPath('tools', 'piper', exe('piper')),
    dataPath('tools', 'piper', 'piper', exe('piper')),
    path.join(dataPath('tools', 'piper'), 'piper.exe'),
    exe('piper'),
    'piper'
  ].filter(Boolean);
}

export async function resolvePiperBinary(settings = loadSettings()) {
  for (const candidate of piperCandidates(settings)) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
    try {
      const res = await runProcess(candidate, ['--help'], { allowFailure: true, timeoutMs: 6000 });
      if (res.code === 0 || /piper/i.test(`${res.stdout}${res.stderr}`)) return candidate;
    } catch { /* try next */ }
  }
  return null;
}

export function resolvePiperVoice(settings = loadSettings(), lang = 'nl') {
  const explicit = settings.piperVoices?.[lang];
  if (explicit && fs.existsSync(explicit)) return explicit;
  const dirs = [
    process.env.PIPER_VOICES_DIR,
    dataPath('voices'),
    dataPath('tools', 'piper', 'voices'),
    path.join(dataPath('tools', 'piper'), 'voices'),
    path.join(dataPath('tools'), 'voices')
  ].filter(Boolean);
  const preferred = lang === 'nl' ? ['nl_NL', 'nl_BE', 'nl'] : (lang === 'de' ? ['de_DE', 'de'] : ['en_US', 'en_GB', 'en']);
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter((name) => /\.onnx$/i.test(name));
    for (const prefix of preferred) {
      const found = files.find((name) => name.toLowerCase().startsWith(`${prefix.toLowerCase()}-`) || name.toLowerCase().startsWith(`${prefix.toLowerCase()}_`));
      if (found) return path.join(dir, found);
    }
  }
  return null;
}

function sapiScriptPath() {
  const dir = ensureDir('cache', 'tts');
  const file = path.join(dir, 'sapi.ps1');
  const script = `param([string]$TextFile,[string]$OutFile,[string]$VoiceName='',[string]$Lang='nl',[int]$Rate=0)
Add-Type -AssemblyName System.Speech
$text = Get-Content -Raw -Encoding UTF8 -Path $TextFile
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($VoiceName) {
  $synth.SelectVoice($VoiceName)
} else {
  $prefix = switch ($Lang) { 'nl' { 'nl-' } 'de' { 'de-' } 'en' { 'en-' } default { $Lang } }
  $match = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name.ToLower().StartsWith($prefix) } | Select-Object -First 1
  if (-not $match) { throw "Geen Windows-stem voor taal $Lang gevonden." }
  $synth.SelectVoice($match.VoiceInfo.Name)
}
$synth.Rate = [Math]::Max(-10, [Math]::Min(10, $Rate))
$synth.SetOutputToWaveFile($OutFile)
$synth.Speak($text)
$synth.Dispose()
`;
  fs.writeFileSync(file, script.replace(/\r?\n/g, '\r\n'), 'utf8');
  return file;
}

async function synthWindowsSapi(text, lang, { rate = 1, voiceName = '' }) {
  if (process.platform !== 'win32') {
    const error = new Error('Windows-stemmen (SAPI) zijn alleen op Windows beschikbaar.');
    error.code = 'LOCAL_TTS_UNAVAILABLE';
    throw error;
  }
  const dir = ensureDir('cache', 'tts');
  const hash = sha256(`sapi|${lang}|${voiceName}|${rate}|${text}`).slice(0, 20);
  const outFile = path.join(dir, `sapi_${lang}_${hash}.wav`);
  if (fs.existsSync(outFile) && fs.statSync(outFile).size > 1000) return { file: outFile, voice: voiceName || `sapi-${lang}` };
  const textFile = path.join(dir, `sapi_${hash}.txt`);
  fs.writeFileSync(textFile, `${text}\n`, 'utf8');
  const sapiRate = Math.max(-10, Math.min(10, Math.round(((Number(rate) || 1) - 1) * 5)));
  const res = await runProcess('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', sapiScriptPath(),
    '-TextFile', textFile, '-OutFile', outFile, '-VoiceName', voiceName || '', '-Lang', lang, '-Rate', String(sapiRate)
  ], { allowFailure: true, timeoutMs: 300000 });
  if (res.code !== 0 || !fs.existsSync(outFile) || fs.statSync(outFile).size < 1000) {
    const error = new Error(`Windows-stem (SAPI) mislukt voor ${lang}: ${(res.stderr || res.stdout || '').slice(-240)}`);
    error.code = 'LOCAL_TTS_FAILED';
    throw error;
  }
  return { file: outFile, voice: voiceName || `sapi-${lang}` };
}

async function synthPiper(text, lang, settings, { rate = 1 } = {}) {
  const binary = await resolvePiperBinary(settings);
  if (!binary) {
    const error = new Error('Piper TTS is niet gevonden. Installeer Piper en stel piperBinary in of voer Install-VideoStudio.ps1 opnieuw uit.');
    error.code = 'LOCAL_TTS_UNAVAILABLE';
    throw error;
  }
  const model = resolvePiperVoice(settings, lang);
  if (!model) {
    const error = new Error(`Geen Piper-stem voor taal ${lang} gevonden. Stel piperVoices.${lang} in of plaats een .onnx-stem in de map voices van de datamap.`);
    error.code = 'LOCAL_TTS_UNAVAILABLE';
    throw error;
  }
  const dir = ensureDir('cache', 'tts');
  const hash = sha256(`piper|${model}|${rate}|${text}`).slice(0, 20);
  const outFile = path.join(dir, `piper_${lang}_${hash}.wav`);
  if (fs.existsSync(outFile) && fs.statSync(outFile).size > 1000) return { file: outFile, voice: path.basename(model, '.onnx') };
  const lengthScale = Math.max(0.5, Math.min(2, 1 / (Number(rate) || 1)));
  const res = await runProcess(binary, [
    '-m', model, '-f', outFile, '--length-scale', String(Math.round(lengthScale * 1000) / 1000)
  ], { input: `${text}\n`, allowFailure: true, timeoutMs: 600000 });
  if (res.code !== 0 || !fs.existsSync(outFile) || fs.statSync(outFile).size < 1000) {
    const error = new Error(`Piper TTS mislukt voor ${lang}: ${(res.stderr || res.stdout || '').slice(-240)}`);
    error.code = 'LOCAL_TTS_FAILED';
    throw error;
  }
  return { file: outFile, voice: path.basename(model, '.onnx') };
}

async function synthOpenAi(text, lang, { settings, confirmPaidCalls = false, fetchImpl = fetch, voiceOverride = null, rate = 1 }) {
  const base = String(settings.llmBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(base);
  const estimate = estimateExternalCost(settings, 'tts', text.length);
  if (!isLocal && settings.confirmExternalCosts && !confirmPaidCalls) {
    const error = new Error('Kostenbevestiging vereist voor externe voice-over.');
    error.code = 'COST_CONFIRMATION_REQUIRED';
    error.estimate = estimate;
    throw error;
  }
  const apiKey = getSecret('OPENAI_API_KEY');
  if (!apiKey && !isLocal) throw new Error('OPENAI_API_KEY ontbreekt in de lokale geheimen.');
  const voice = voiceOverride || settings.ttsVoice || 'alloy';
  const dir = ensureDir('cache', 'tts');
  const hash = sha256(`openai|${settings.ttsModel}|${voice}|${rate}|${text}`).slice(0, 20);
  const outFile = path.join(dir, `openai_${lang}_${hash}.mp3`);
  if (fs.existsSync(outFile) && fs.statSync(outFile).size > 1000) return { file: outFile, voice, cost_estimate: isLocal ? null : estimate };
  const res = await fetchImpl(`${base}/audio/speech`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model: settings.ttsModel || 'gpt-4o-mini-tts',
      voice,
      input: text,
      speed: rate,
      response_format: 'mp3'
    }),
    signal: AbortSignal.timeout(10 * 60 * 1000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`TTS-provider gaf HTTP ${res.status}: ${body.slice(0, 160)}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1000) throw new Error('TTS-provider leverde geen bruikbaar audiobestand.');
  fs.writeFileSync(outFile, buffer);
  return { file: outFile, voice, cost_estimate: isLocal ? null : estimate };
}

async function synthSegment(text, lang, { provider, settings, confirmPaidCalls, fetchImpl, voiceId, rate }) {
  if (provider === 'piper') return synthPiper(text, lang, settings, { rate });
  if (provider === 'windows-sapi') return synthWindowsSapi(text, lang, { rate, voiceName: settings.sapiVoices?.[lang] || '' });
  if (EXTERNAL_TTS_PROVIDERS.has(provider)) return synthOpenAi(text, lang, { settings, confirmPaidCalls, fetchImpl, voiceOverride: voiceId, rate });
  throw new Error(`TTS-provider ${provider} is niet beschikbaar.`);
}

/**
 * Detected local/external TTS capabilities for the status API and the UI.
 */
export async function detectTtsInfo(settings = loadSettings()) {
  const piperBinary = await resolvePiperBinary(settings);
  const piperVoices = { nl: resolvePiperVoice(settings, 'nl'), de: resolvePiperVoice(settings, 'de'), en: resolvePiperVoice(settings, 'en') };
  let sapiVoices = [];
  const sapiAvailable = process.platform === 'win32';
  if (sapiAvailable) {
    try {
      const res = await runProcess('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }"
      ], { allowFailure: true, timeoutMs: 10000 });
      sapiVoices = String(res.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line.includes('|')).map((line) => {
        const [name, culture] = line.split('|');
        return { name, culture };
      });
    } catch { sapiVoices = []; }
  }
  return {
    piper: { available: Boolean(piperBinary), binary: piperBinary, voices: piperVoices },
    windows_sapi: { available: sapiAvailable, voices: sapiVoices, configured: settings.sapiVoices || {} },
    openai: { available: Boolean(getSecret('OPENAI_API_KEY')) }
  };
}

/* ---------------------------- Narration segments --------------------------- */

/**
 * Build the spoken segments (instruction steps + safety warnings) with their
 * target start/end time in the edited content (relative to the content start,
 * after the intro). Pure helper; used by the renderer and tests.
 */
export function buildNarrationSegments(project, lang, { timeline = null, contentDuration = null } = {}) {
  const analysis = project.analysis || {};
  const translation = project.translations?.[lang];
  const rawSteps = translation?.steps?.length ? translation.steps : (analysis.steps || []);
  const intro = Number(timeline?.introSeconds ?? 0);
  const duration = Number(contentDuration ?? timeline?.contentDuration ?? analysis.duration ?? 0);
  const mapTime = (t) => {
    const mapped = timeline && typeof timeline.mapSourceToOutput === 'function' ? timeline.mapSourceToOutput(Number(t) || 0) - intro : (Number(t) || 0);
    return Math.max(0, Math.min(duration || Infinity, mapped));
  };
  const keyOf = (text) => stripStepPrefix(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const items = [];
  const seen = new Set();
  const add = (text, start, end, kind) => {
    const clean = cleanNarrationText(text);
    const key = keyOf(clean);
    if (!clean || !key || seen.has(key)) return;
    seen.add(key);
    const s = mapTime(start ?? 0);
    const e = Math.max(s + 0.5, mapTime(end ?? ((Number(start) || 0) + 2)));
    items.push({ kind, text: clean, targetStart: round(s, 2), targetEnd: round(e, 2) });
  };
  for (const step of rawSteps) add(step.text || step.title, step.start, step.end, 'step');

  // When TTS replaces the original audio, spoken safety warnings must be kept.
  const looksCorrupt = (text) => /\|/.test(String(text || '')) || /[a-zà-ÿ]{2}\d[a-zà-ÿ]/i.test(String(text || ''));
  const ocrWarnings = (analysis.onscreen || []).filter((b) => b.is_warning && !looksCorrupt(b.text));
  const warningCandidates = [
    ...ocrWarnings.map((w) => ({ text: w.text, start: w.start, end: w.end })),
    ...(analysis.warnings || []).filter((w) => w.source !== 'ocr' || !looksCorrupt(w.text))
      .filter((w) => !ocrWarnings.some((o) => keyOf(o.text) === keyOf(w.text)))
      .map((w) => ({ text: w.text, start: w.start, end: w.end }))
  ];
  for (const warning of warningCandidates) {
    if (keyOf(warning.text) && keyOf(warning.text).length >= 6) add(warning.text, warning.start, warning.end, 'warning');
  }
  items.sort((a, b) => a.targetStart - b.targetStart);
  return items;
}

/* ------------------------------ Voice-over -------------------------------- */

export async function importManualVoiceover(project, lang, sourcePath) {
  if (!fs.existsSync(sourcePath)) throw new Error('Voice-overbestand niet gevonden.');
  const allowed = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus']);
  const ext = path.extname(sourcePath).toLowerCase();
  if (!allowed.has(ext)) throw new Error('Audiobestandstype niet ondersteund.');
  const dir = projectFile(project.id, 'voiceover');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `voiceover-${lang}-manual${ext}`);
  fs.copyFileSync(sourcePath, target);
  const probe = await probeMediaAudio(target);
  return { file: target, source: 'manual', duration: probe.duration, created_at: nowIso() };
}

async function probeMediaAudio(file) {
  try {
    const info = await probeMedia(file);
    return { duration: info.duration, has_audio: info.has_audio };
  } catch {
    // Audio-only files may not have a video stream; ffprobe still returns a format duration.
    const info = await ffprobeJson(file);
    return { duration: Number(info.format?.duration || 0), has_audio: true };
  }
}

async function composeAlignedVoice(segments, outFile, contentDuration) {
  const args = [];
  const filters = [];
  segments.forEach((seg, idx) => {
    args.push('-i', seg.file);
    const tempo = seg.tempo && Math.abs(seg.tempo - 1) > 0.001 ? `atempo=${seg.tempo.toFixed(3)},` : '';
    const delayMs = Math.round((seg.placedStart || 0) * 1000);
    filters.push(`[${idx}:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,${tempo}adelay=${delayMs}|${delayMs}[v${idx}]`);
  });
  if (segments.length === 1) {
    filters.push(`[v0]apad=whole_dur=${round(contentDuration, 3)},atrim=0:${round(contentDuration, 3)}[aout]`);
  } else {
    filters.push(`${segments.map((_, idx) => `[v${idx}]`).join('')}amix=inputs=${segments.length}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur=${round(contentDuration, 3)},atrim=0:${round(contentDuration, 3)}[aout]`);
  }
  await runFfmpeg([...args, '-filter_complex', filters.join(';'), '-map', '[aout]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', outFile], { timeoutMs: 30 * 60 * 1000 });
  if (!fs.existsSync(outFile) || fs.statSync(outFile).size < 1000) throw new Error('Voice-over kon niet worden samengesteld.');
  return outFile;
}

/**
 * Prepare the voice-over track for a language. Returns a description used by
 * the renderer. For TTS the narration is split per step and placed at the
 * step's position in the edited timeline; sync is checked against the content
 * duration. Manual files keep the tempo-fit strategy (0.75–1.35× + pad/trim).
 */
export async function prepareVoiceover(project, lang, {
  confirmPaidCalls = false,
  fetchImpl = fetch,
  contentDuration = null,
  timeline = null,
  recordKey = null,
  subdir = ''
} = {}) {
  const settings = loadSettings();
  const options = project.options.voice || { mode: 'none' };
  const mode = options.mode || 'none';
  const updated = structuredClone(project);
  const storeKey = recordKey || lang;
  const record = updated.voiceovers?.[storeKey] || {};
  const targetDuration = Number(contentDuration ?? timeline?.contentDuration ?? project.analysis?.duration ?? 0.1) || 0.1;

  if (mode === 'none') {
    return { type: 'silent', language: lang, mode };
  }
  if (mode === 'original') {
    return { type: 'original', language: lang, mode };
  }

  if (mode === 'manual') {
    const manualPath = record.manualFile || options.manualFiles?.[lang] || null;
    if (!manualPath || !fs.existsSync(manualPath)) {
      throw new Error(`Geen handmatig ingesproken bestand voor taal ${lang}. Importeer eerst een audiobestand.`);
    }
    const probe = await probeMediaAudio(manualPath);
    const voiceDuration = probe.duration || 0;
    const drift = round(voiceDuration - targetDuration, 2);
    let tempo = 1;
    let strategy = 'none';
    if (targetDuration > 0 && voiceDuration > 0) {
      const ratio = voiceDuration / targetDuration;
      if (ratio > 1.02 || ratio < 0.98) {
        tempo = Math.min(1.35, Math.max(0.75, ratio));
        strategy = ratio > 1.35 ? 'TRIM_TAIL' : (ratio < 0.75 ? 'PAD_SILENCE' : 'TEMPO_FIT');
      }
    }
    record.source = 'manual';
    record.file = manualPath;
    record.duration = round(voiceDuration);
    record.sync = {
      target_duration: round(targetDuration),
      voice_duration: round(voiceDuration),
      initial_drift_seconds: drift,
      tempo: round(tempo, 3),
      strategy,
      checked_at: nowIso()
    };
    updated.voiceovers = { ...(updated.voiceovers || {}), [storeKey]: record };
    updateProject(project.id, (p) => ({ ...p, voiceovers: { ...(p.voiceovers || {}), [storeKey]: updated.voiceovers[storeKey] } }));
    return {
      type: 'file', file: manualPath, source: 'manual', language: lang, mode,
      rate: Number(options.rate) || 1,
      volume: Number.isFinite(Number(options.volume)) ? Number(options.volume) : 1,
      tempo,
      padToSeconds: targetDuration > voiceDuration ? round(targetDuration - voiceDuration, 2) : 0,
      trimToSeconds: targetDuration > 0 && voiceDuration * (1 / tempo) > targetDuration ? round(targetDuration, 2) : null,
      sync: record.sync,
      music: resolveMusic(project)
    };
  }

  // TTS: per-step synthesized and aligned to the edited timeline.
  const provider = effectiveProvider(project, settings);
  if (provider === 'none') throw new Error('TTS-provider staat niet aan. Stel ttsProvider in de instellingen in.');
  const targetLang = lang === 'original' ? normalizeSourceLanguage(project.analysis, project) : lang;
  const sourceLang = normalizeSourceLanguage(project.analysis, project);
  const voiceId = options.voiceId || null;
  const rate = Number(options.rate) || 1;
  const narration = buildNarrationSegments(project, lang, { timeline, contentDuration: targetDuration });
  if (!narration.length) throw new Error(`Geen tekst om in te spreken voor taal ${lang}.`);
  const dir = subdir ? projectFile(project.id, 'voiceover', subdir) : projectFile(project.id, 'voiceover');
  fs.mkdirSync(dir, { recursive: true });
  const alignedFile = path.join(dir, `voiceover-${lang}-aligned.wav`);
  // Reuse an already aligned voice track when the narration, timeline, voice
  // and provider did not change: a new render must not re-synthesize audio.
  const narrationHash = sha256(JSON.stringify({
    provider, targetLang, rate, voiceId,
    voiceModel: settings.piperVoices?.[targetLang] || resolvePiperVoice(settings, targetLang) || null,
    music: options.musicFile || null,
    contentDuration: targetDuration,
    segments: narration.map((n) => [n.kind, n.text, n.targetStart, n.targetEnd])
  }));
  if (record.aligned && record.input_hash === narrationHash && record.file && fs.existsSync(record.file)) {
    return {
      type: 'file', file: record.file, source: provider, provider, language: lang, mode,
      rate, volume: Number.isFinite(Number(options.volume)) ? Number(options.volume) : 1,
      tempo: 1, padToSeconds: 0, trimToSeconds: null,
      aligned: true, sync: record.sync, music: resolveMusic(project), reused: true
    };
  }
  const translateCache = new Map();
  const placed = [];
  let cursor = 0;
  let totalCost = 0;
  let voiceName = null;
  for (let idx = 0; idx < narration.length; idx += 1) {
    const seg = narration[idx];
    let text = seg.text;
    if (targetLang !== sourceLang) {
      const tr = await translateUnit(text, sourceLang, targetLang, { settings, confirmPaidCalls, fetchImpl, cache: translateCache });
      text = tr.text || text;
    }
    const synth = await synthSegment(text, targetLang, {
      provider, settings, confirmPaidCalls, fetchImpl, voiceId, rate
    });
    voiceName = synth.voice || voiceName;
    totalCost += Number(synth.cost_estimate?.estimated_usd) || 0;
    const probe = await probeMediaAudio(synth.file);
    const voiceDuration = probe.duration || 0;
    const start = Math.max(seg.targetStart, cursor);
    const nextTarget = idx + 1 < narration.length ? narration[idx + 1].targetStart : targetDuration;
    const slot = Math.max(0.4, nextTarget - start);
    let tempo = 1;
    if (voiceDuration > slot * 1.02) tempo = Math.min(1.4, voiceDuration / slot);
    const effectiveDuration = voiceDuration / tempo;
    placed.push({
      ...seg, text, file: synth.file, placedStart: round(start, 3),
      voiceDuration: round(voiceDuration, 2), tempo: round(tempo, 3),
      drift_seconds: round(start - seg.targetStart, 2)
    });
    cursor = start + effectiveDuration + 0.22;
  }
  await composeAlignedVoice(placed, alignedFile, targetDuration);
  const maxDrift = placed.reduce((max, seg) => Math.max(max, Math.abs(seg.drift_seconds)), 0);
  const lastEnd = placed.reduce((max, seg) => Math.max(max, seg.placedStart + seg.voiceDuration / seg.tempo), 0);
  record.source = provider;
  record.provider = provider;
  record.voice = voiceName;
  record.file = alignedFile;
  record.aligned = true;
  record.segments = placed.map((seg) => ({
    kind: seg.kind, text: seg.text, start: seg.placedStart, target_start: seg.targetStart,
    duration: seg.voiceDuration, tempo: seg.tempo, drift_seconds: seg.drift_seconds
  }));
  record.duration = round(lastEnd);
  record.cost_estimate = totalCost > 0 ? { estimated_usd: Math.round(totalCost * 10000) / 10000 } : null;
  record.sync = {
    target_duration: round(targetDuration),
    voice_duration: round(lastEnd),
    initial_drift_seconds: round(lastEnd - targetDuration, 2),
    max_step_drift_seconds: round(maxDrift, 2),
    tempo: 1,
    strategy: 'STEP_ALIGNED',
    segments: placed.length,
    checked_at: nowIso()
  };
  record.input_hash = narrationHash;
  updated.voiceovers = { ...(updated.voiceovers || {}), [storeKey]: record };
  updateProject(project.id, (p) => ({ ...p, voiceovers: { ...(p.voiceovers || {}), [storeKey]: updated.voiceovers[storeKey] } }));
  return {
    type: 'file', file: alignedFile, source: provider, provider, language: lang, mode,
    rate, volume: Number.isFinite(Number(options.volume)) ? Number(options.volume) : 1,
    tempo: 1, padToSeconds: 0, trimToSeconds: null,
    aligned: true, sync: record.sync, music: resolveMusic(project), reused: false
  };
}

export function resolveMusic(project) {
  const options = project.options.voice || {};
  if (!options.musicFile) return null;
  if (!options.musicRightsConfirmed) {
    return { error: 'Muziek is niet gebruikt: bevestig eerst dat je toestemming hebt voor het muziekbestand.' };
  }
  const source = options.musicFile;
  if (!fs.existsSync(source)) return { error: 'Muziekbestand niet gevonden.' };
  const dir = projectFile(project.id, 'music');
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(source).toLowerCase() || '.mp3';
  const target = path.join(dir, `music${ext}`);
  if (path.resolve(source) !== path.resolve(target)) fs.copyFileSync(source, target);
  return { file: target, volume: Number.isFinite(Number(options.musicVolume)) ? Number(options.musicVolume) : 0.12, rights_confirmed: true };
}
