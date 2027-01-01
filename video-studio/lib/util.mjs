import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashObject(value) {
  return sha256(JSON.stringify(value));
}

export function nowIso() {
  return new Date().toISOString();
}

export function readJson(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    // Windows PowerShell 5 writes a UTF-8 BOM with Set-Content -Encoding UTF8;
    // strip it so settings.json written by the installer always parses.
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, filePath);
}

export function writeTextAtomic(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, filePath);
}

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function round(value, digits = 2) {
  const f = 10 ** digits;
  return Math.round(Number(value) * f) / f;
}

/**
 * Run a process without a shell. Resolves with stdout/stderr/exit code.
 * Rejects on a non-zero exit code unless allowFailure is set.
 */
export function runProcess(command, args = [], {
  cwd = undefined,
  env = undefined,
  timeoutMs = 0,
  allowFailure = false,
  onStdout = null,
  onStderr = null,
  input = null
} = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env: env ? { ...process.env, ...env } : process.env,
        windowsHide: true,
        shell: false
      });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = '';
    let stderr = '';
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, timeoutMs);
    }
    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      if (onStdout) onStdout(text);
    });
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (onStderr) onStderr(text);
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      const result = { code, stdout, stderr, ok: code === 0 };
      if (code !== 0 && !allowFailure) {
        const error = new Error(`${path.basename(command)} eindigde met code ${code}: ${stderr.slice(-600)}`);
        error.code = code;
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve(result);
    });
    if (input !== null) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function normalizeText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim();
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const ALLOWED_LANGUAGES = Object.freeze(['nl', 'de', 'en', 'original']);
export const ALLOWED_FORMATS = Object.freeze({
  'youtube-16x9': { width: 1920, height: 1080, label: 'YouTube horizontaal 16:9', orientation: 'landscape' },
  'shorts-9x16': { width: 1080, height: 1920, label: 'YouTube Shorts 9:16', orientation: 'portrait' },
  'reels-9x16': { width: 1080, height: 1920, label: 'Instagram Reels 9:16', orientation: 'portrait' },
  'facebook-16x9': { width: 1920, height: 1080, label: 'Facebook-video 16:9', orientation: 'landscape' }
});
