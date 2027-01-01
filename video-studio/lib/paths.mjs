/**
 * Path resolution for the local STIHLDecoder Video Studio.
 *
 * Source videos, renders, caches and secrets are kept outside the repository
 * under the studio data directory (Windows: %LOCALAPPDATA%\STIHLDecoder\VideoStudio).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const STUDIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(STUDIO_DIR, '..');

export function defaultDataDir() {
  if (process.env.VIDEO_STUDIO_DATA_DIR) return path.resolve(process.env.VIDEO_STUDIO_DATA_DIR);
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, 'STIHLDecoder', 'VideoStudio');
  }
  return path.join(REPO_ROOT, 'video-studio-data');
}

export function getDataDir() {
  const dir = defaultDataDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function dataPath(...parts) {
  const resolved = path.resolve(getDataDir(), ...parts);
  const root = path.resolve(getDataDir());
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Pad buiten de Video Studio-datafolder is niet toegestaan.');
  }
  return resolved;
}

export function ensureDir(...parts) {
  const dir = parts.length ? dataPath(...parts) : getDataDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getStudioSubdir(name) {
  return ensureDir(name);
}

export function slugify(value) {
  const base = String(value || 'project')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'project';
  return base;
}

export function safeResolveInside(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, target);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function platformInfo() {
  return { platform: process.platform, arch: process.arch, node: process.version, home: os.homedir() };
}
