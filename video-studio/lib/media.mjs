/**
 * FFmpeg wrapper: detection, probing, audio extraction, silence/scene
 * detection, frame extraction and hardware-accelerated encoding selection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, dataPath, STUDIO_DIR, getDataDir } from './paths.mjs';
import { runProcess, sha256, readJson, writeJsonAtomic } from './util.mjs';
import { loadSettings } from './settings.mjs';

let toolCache = null;

async function which(command) {
  try {
    const probe = process.platform === 'win32' ? 'where' : 'which';
    const result = await runProcess(probe, [command], { allowFailure: true, timeoutMs: 5000 });
    return result.code === 0;
  } catch {
    return false;
  }
}

async function resolveBinary(configured, envName, fallbackName) {
  const candidates = [];
  const exe = process.platform === 'win32' ? '.exe' : '';
  if (process.env[envName]) candidates.push(process.env[envName]);
  if (configured) candidates.push(configured);
  // Installer-managed locations: <dataDir>/tools/ffmpeg/bin and video-studio/bin.
  candidates.push(path.join(getDataDir(), 'tools', `${fallbackName}${exe}`));
  candidates.push(path.join(getDataDir(), 'tools', fallbackName, 'bin', `${fallbackName}${exe}`));
  candidates.push(path.join(getDataDir(), 'tools', fallbackName, `${fallbackName}${exe}`));
  candidates.push(path.join(STUDIO_DIR, 'bin', `${fallbackName}${exe}`));
  candidates.push(`${fallbackName}${exe}`, fallbackName);
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) continue;
    try {
      const res = await runProcess(candidate, ['-version'], { allowFailure: true, timeoutMs: 6000 });
      if (res.code === 0) return { path: candidate, version: (res.stdout.split('\n')[0] || '').trim() };
    } catch { /* try next */ }
  }
  return null;
}

export async function detectTools({ force = false } = {}) {
  if (toolCache && !force) return toolCache;
  const settings = loadSettings();
  const ffmpeg = await resolveBinary(settings.ffmpegPath, 'FFMPEG_PATH', 'ffmpeg');
  const ffprobe = await resolveBinary(settings.ffprobePath, 'FFPROBE_PATH', 'ffprobe');
  let encoders = {};
  if (ffmpeg) {
    const enc = await runProcess(ffmpeg.path, ['-hide_banner', '-encoders'], { allowFailure: true, timeoutMs: 8000 });
    const text = enc.stdout || '';
    for (const name of ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'aac']) {
      encoders[name] = new RegExp(`\\b${name}\\b`).test(text);
    }
  }
  const hardware = {};
  if (ffmpeg) {
    for (const name of ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox']) {
      if (!encoders[name]) continue;
      try {
        const test = await runProcess(ffmpeg.path, [
          '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.2',
          '-c:v', name, '-f', 'null', '-'
        ], { allowFailure: true, timeoutMs: 15000 });
        hardware[name] = test.code === 0;
      } catch {
        hardware[name] = false;
      }
    }
  }
  const tools = {
    ffmpeg: ffmpeg ? ffmpeg.path : null,
    ffprobe: ffprobe ? ffprobe.path : null,
    ffmpeg_version: ffmpeg?.version || null,
    ffprobe_version: ffprobe?.version || null,
    encoders,
    hardware,
    selected_encoder: selectEncoder(settings.hwAccel, encoders, hardware)
  };
  toolCache = tools;
  return tools;
}

function selectEncoder(preference, encoders, hardware) {
  const order = preference && preference !== 'auto'
    ? [preference]
    : ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
  for (const name of order) {
    if (name === 'libx264') return encoders.libx264 ? 'libx264' : null;
    if (hardware[name]) return name;
  }
  return encoders.libx264 ? 'libx264' : null;
}

export function encoderArgs(encoder, { crf = 20, fps = 30, preset = 'medium' } = {}) {
  if (encoder === 'h264_nvenc') {
    return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-cq', String(Math.max(18, crf - 2)), '-b:v', '0', '-r', String(fps)];
  }
  if (encoder === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-global_quality', String(Math.max(18, crf - 1)), '-r', String(fps)];
  }
  if (encoder === 'h264_amf') {
    return ['-c:v', 'h264_amf', '-quality', 'quality', '-qp_i', String(crf), '-qp_p', String(crf), '-r', String(fps)];
  }
  if (encoder === 'h264_videotoolbox') {
    return ['-c:v', 'h264_videotoolbox', '-b:v', '8M', '-r', String(fps)];
  }
  return ['-c:v', 'libx264', '-preset', String(preset || 'medium'), '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(fps)];
}

export async function requireFfmpeg() {
  const tools = await detectTools();
  if (!tools.ffmpeg) throw new Error('FFmpeg is niet gevonden. Installeer FFmpeg en zet het pad in de instellingen of in de map video-studio/bin.');
  return tools;
}

export async function ffprobeJson(file) {
  const tools = await requireFfmpeg();
  if (!tools.ffprobe) throw new Error('ffprobe is niet gevonden.');
  const res = await runProcess(tools.ffprobe, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file
  ], { timeoutMs: 60000 });
  return JSON.parse(res.stdout || '{}');
}

export async function probeMedia(file) {
  if (!fs.existsSync(file)) throw new Error(`Bronbestand bestaat niet: ${file}`);
  const info = await ffprobeJson(file);
  const video = (info.streams || []).find((s) => s.codec_type === 'video');
  const audio = (info.streams || []).find((s) => s.codec_type === 'audio');
  const duration = Number(info.format?.duration || video?.duration || 0);
  let fps = 0;
  if (video?.avg_frame_rate) {
    const [a, b] = String(video.avg_frame_rate).split('/').map(Number);
    if (b) fps = a / b;
  }
  return {
    path: file,
    size_bytes: Number(info.format?.size || 0),
    format: info.format?.format_name || null,
    duration: Number.isFinite(duration) ? duration : 0,
    width: Number(video?.width || 0),
    height: Number(video?.height || 0),
    video_codec: video?.codec_name || null,
    audio_codec: audio?.codec_name || null,
    has_audio: Boolean(audio),
    fps: Number.isFinite(fps) ? Math.round(fps * 100) / 100 : 0,
    bit_rate: Number(info.format?.bit_rate || 0)
  };
}

export async function runFfmpeg(args, options = {}) {
  const tools = await requireFfmpeg();
  return runProcess(tools.ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], options);
}

export async function extractAudioWav(inputFile, outFile) {
  ensureDir();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await runFfmpeg(['-i', inputFile, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outFile], { timeoutMs: 600000 });
  return outFile;
}

export async function detectSilences(file, { thresholdDb = -32, minSeconds = 0.8 } = {}) {
  const tools = await requireFfmpeg();
  const res = await runProcess(tools.ffmpeg, [
    '-hide_banner', '-nostdin', '-i', file, '-vn',
    '-af', `silencedetect=noise=${thresholdDb}dB:d=${minSeconds}`, '-f', 'null', '-'
  ], { allowFailure: true, timeoutMs: 600000 });
  const text = `${res.stderr || ''}`;
  const starts = [...text.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const silences = [];
  for (let i = 0; i < starts.length; i += 1) {
    const start = Math.max(0, starts[i]);
    const end = ends[i] ?? null;
    if (end !== null && end > start) silences.push({ start: round2(start), end: round2(end) });
  }
  return silences;
}

export async function detectScenes(file, threshold = 0.32) {
  const tools = await requireFfmpeg();
  const res = await runProcess(tools.ffmpeg, [
    '-hide_banner', '-nostdin', '-i', file, '-an',
    '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'
  ], { allowFailure: true, timeoutMs: 900000 });
  const text = `${res.stderr || ''}`;
  const times = [];
  for (const match of text.matchAll(/pts_time:([\d.]+)/g)) {
    const t = Number(match[1]);
    if (Number.isFinite(t)) times.push(round2(t));
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

export async function extractFrame(file, timeSeconds, outFile, { width = null } = {}) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const args = ['-ss', String(Math.max(0, Number(timeSeconds) || 0)), '-i', file, '-frames:v', '1'];
  if (width) args.push('-vf', `scale=${width}:-2`);
  args.push('-q:v', '2', outFile);
  await runFfmpeg(args, { timeoutMs: 120000 });
  return outFile;
}

export async function extractFramesForOcr(file, timesSeconds, outDir, { width = 1280 } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const out = [];
  for (const time of timesSeconds) {
    const framePath = path.join(outDir, `frame_${String(Math.round(time * 100)).padStart(6, '0')}.jpg`);
    if (!fs.existsSync(framePath)) {
      await extractFrame(file, time, framePath, { width });
    }
    out.push({ time, path: framePath });
  }
  return out;
}

export async function countFramesOrDuration(file) {
  const info = await probeMedia(file);
  return info.duration;
}

export async function toJpgFromPng(input, output, quality = 2) {
  await runFfmpeg(['-i', input, '-frames:v', '1', '-q:v', String(quality), output], { timeoutMs: 60000 });
  return output;
}

/**
 * Measure integrated loudness (LUFS), loudness range and true peak of an
 * audio or video file with FFmpeg's EBU R128 analyzer.
 */
export async function measureLoudness(file) {
  const tools = await requireFfmpeg();
  const res = await runProcess(tools.ffmpeg, [
    '-hide_banner', '-nostdin', '-i', file, '-vn',
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'
  ], { allowFailure: true, timeoutMs: 300000 });
  const text = `${res.stderr || ''}`;
  const jsonStart = text.lastIndexOf('{');
  const jsonEnd = text.lastIndexOf('}');
  let parsed = null;
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try { parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1)); } catch { parsed = null; }
  }
  if (!parsed) return { measured: false, message: 'Luidheid kon niet worden gemeten.' };
  const num = (value) => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 : null);
  return {
    measured: true,
    integrated_lufs: num(parsed.input_i),
    true_peak_db: num(parsed.input_tp),
    lra: num(parsed.input_lra),
    threshold: num(parsed.input_thresh),
    target_lufs: -16,
    checked_at: new Date().toISOString()
  };
}

export function loudnessOk(measurement, { target = -16, tolerance = 2.5, maxTruePeak = -1.0 } = {}) {
  if (!measurement?.measured || measurement.integrated_lufs === null) return false;
  return Math.abs(measurement.integrated_lufs - target) <= tolerance
    && (measurement.true_peak_db === null || measurement.true_peak_db <= maxTruePeak + 0.5);
}

export function cacheKeyForFile(file) {
  const stat = fs.statSync(file);
  return sha256(`${path.resolve(file)}:${stat.size}:${stat.mtimeMs}`);
}

export function toolCachePath() {
  ensureDir('cache');
  return dataPath('cache', 'tools.json');
}

export function loadCachedTools() {
  return readJson(toolCachePath(), null);
}

export function storeCachedTools(tools) {
  writeJsonAtomic(toolCachePath(), { ...tools, checked_at: new Date().toISOString() });
}

function round2(v) { return Math.round(v * 100) / 100; }
