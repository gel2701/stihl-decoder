/**
 * Studio settings and secrets.
 *
 * Non-secret settings live in <dataDir>/settings.json. Secrets stay in
 * <dataDir>/secrets.env with mode 0600 and are never returned to the browser.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic, clamp } from './util.mjs';

export const SECRET_KEYS = Object.freeze([
  'OPENAI_API_KEY',
  'YOUTUBE_API_KEY',
  'DASHBOARD_ADMIN_KEY',
  'LIBRETRANSLATE_API_KEY'
]);

export const DEFAULT_SETTINGS = Object.freeze({
  port: 4317,
  host: '127.0.0.1',
  ffmpegPath: '',
  ffprobePath: '',
  hwAccel: 'auto',
  outputFps: 30,
  videoCrf: 20,
  videoPreset: 'fast',
  audioBitrate: '192k',
  whisperBinary: '',
  whisperModel: '',
  whisperLanguage: 'auto',
  ocrLanguages: ['eng', 'nld', 'deu'],
  ocrIntervalSeconds: 2,
  ocrMinConfidence: 75,
  silenceThresholdDb: -32,
  silenceMinSeconds: 0.8,
  transcriptionProvider: 'local',
  transcribeModel: 'whisper-1',
  transcribeCostPerMinuteUsd: 0.006,
  translationProvider: 'local-ai',
  localAiPython: '',
  llmBaseUrl: 'https://api.openai.com/v1',
  llmModel: 'gpt-4o-mini',
  translateCostPerMillionTokensUsd: 0.6,
  libretranslateUrl: '',
  ttsProvider: 'none',
  ttsModel: 'gpt-4o-mini-tts',
  ttsVoice: 'alloy',
  piperBinary: '',
  piperVoices: { nl: '', de: '', en: '' },
  sapiVoices: { nl: '', de: '', en: '' },
  ttsCostPerMillionCharsUsd: 15,
  dashboardBaseUrl: 'https://www.stihldecoder.nl',
  ytDlpEnabled: false,
  ytDlpPath: 'yt-dlp',
  confirmExternalCosts: true,
  defaultLanguages: ['nl', 'de'],
  defaultFormats: ['youtube-16x9'],
  defaultVoiceMode: 'none',
  defaultCreateTrailer: false,
  trailerSeconds: 20
});

const EDITABLE_KEYS = Object.keys(DEFAULT_SETTINGS);

let cachedSecrets = null;

function secretsPath() {
  ensureDir();
  return dataPath('secrets.env');
}

function settingsPath() {
  ensureDir();
  return dataPath('settings.json');
}

export function loadSettings() {
  const stored = readJson(settingsPath(), {}) || {};
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  for (const key of EDITABLE_KEYS) {
    if (merged[key] === undefined || merged[key] === null) merged[key] = DEFAULT_SETTINGS[key];
  }
  const dataDir = path.dirname(settingsPath());
  merged.port = clamp(merged.port, 1024, 65535);
  return merged;
}

export function saveSettings(patch = {}) {
  const next = { ...loadSettings() };
  for (const [key, value] of Object.entries(patch || {})) {
    if (!EDITABLE_KEYS.includes(key)) continue;
    next[key] = value;
  }
  next.port = clamp(next.port, 1024, 65535);
  next.ocrIntervalSeconds = clamp(next.ocrIntervalSeconds, 0.5, 10);
  next.ocrMinConfidence = clamp(next.ocrMinConfidence, 0, 100);
  next.silenceThresholdDb = clamp(next.silenceThresholdDb, -60, -10);
  next.silenceMinSeconds = clamp(next.silenceMinSeconds, 0.3, 5);
  next.outputFps = clamp(next.outputFps, 24, 60);
  next.videoCrf = clamp(next.videoCrf, 16, 30);
  next.videoPreset = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'].includes(next.videoPreset) ? next.videoPreset : 'fast';
  writeJsonAtomic(settingsPath(), next);
  return next;
}

export function parseEnvFile(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    for (const line of fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      let value = trimmed.slice(idx + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      out[key] = value;
    }
  } catch { /* ignore */ }
  return out;
}

export function loadSecrets({ force = false } = {}) {
  if (cachedSecrets && !force) return cachedSecrets;
  const fileSecrets = parseEnvFile(secretsPath());
  const secrets = {};
  for (const key of SECRET_KEYS) {
    const value = process.env[key] || fileSecrets[key] || '';
    secrets[key] = value;
    if (value) process.env[key] = value;
  }
  cachedSecrets = secrets;
  return secrets;
}

export function saveSecrets(patch = {}) {
  const current = parseEnvFile(secretsPath());
  for (const key of SECRET_KEYS) {
    if (!(key in (patch || {}))) continue;
    const value = String(patch[key] ?? '').trim();
    if (!value) delete current[key];
    else current[key] = value;
  }
  const lines = ['# STIHLDecoder Video Studio secrets — lokaal bestand, nooit in GitHub of rapporten plaatsen.'];
  for (const key of SECRET_KEYS) {
    if (current[key]) lines.push(`${key}=${current[key]}`);
  }
  const filePath = secretsPath();
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, { mode: 0o600 });
  try { fs.chmodSync(filePath, 0o600); } catch { /* best effort on Windows */ }
  cachedSecrets = null;
  return secretStatus();
}

export function secretStatus() {
  const secrets = loadSecrets({ force: true });
  const result = {};
  for (const key of SECRET_KEYS) result[key] = { configured: Boolean(secrets[key]) };
  return result;
}

export function getSecret(name) {
  const secrets = loadSecrets();
  return secrets[name] || process.env[name] || '';
}

export function publicSettings() {
  return { settings: loadSettings(), secrets: secretStatus(), dataDir: path.dirname(settingsPath()) };
}

/**
 * Cost estimator for external AI services. Always presented before a paid call.
 */
export function estimateExternalCost(settings, kind, units) {
  if (kind === 'transcribe') {
    const minutes = Math.max(0, Number(units) || 0) / 60;
    return { service: 'transcriptie', units: `${Math.ceil(minutes * 60)} s audio`, estimated_usd: round4(minutes * settings.transcribeCostPerMinuteUsd), note: 'Schatting op basis van de ingestelde prijs per audiminuut; de werkelijke factuur van de provider kan afwijken.' };
  }
  if (kind === 'translate') {
    const tokens = Math.max(0, Number(units) || 0);
    return { service: 'vertaling', units: `${Math.round(tokens)} tokens (schatting)`, estimated_usd: round4((tokens / 1_000_000) * settings.translateCostPerMillionTokensUsd), note: 'Schatting op basis van geschatte tokens en de ingestelde prijs per miljoen tokens.' };
  }
  if (kind === 'tts') {
    const chars = Math.max(0, Number(units) || 0);
    return { service: 'voice-over', units: `${Math.round(chars)} tekens`, estimated_usd: round4((chars / 1_000_000) * settings.ttsCostPerMillionCharsUsd), note: 'Schatting op basis van tekens en de ingestelde prijs per miljoen tekens.' };
  }
  return { service: kind, units: String(units ?? ''), estimated_usd: 0, note: 'Lokale verwerking; geen externe kosten.' };
}

function round4(value) {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

export const settingsInternals = { secretsPath, settingsPath };
