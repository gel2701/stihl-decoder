/**
 * Central STIHLDecoder brand profile.
 *
 * One editable profile drives colours, typography, intro/outro, step labels,
 * info bar, disclaimers and thumbnails. Defaults live in
 * video-studio/brand/stihldecoder-brand.json; local edits are stored in the
 * studio data folder so the repository default stays clean.
 */
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_DIR, REPO_ROOT, dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic } from './util.mjs';

const DEFAULT_BRAND_FILE = path.join(STUDIO_DIR, 'brand', 'stihldecoder-brand.json');
const OVERRIDE_FILE_NAME = 'brand.json';

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && out[key] && typeof out[key] === 'object') {
      out[key] = deepMerge(out[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function overridePath() {
  ensureDir();
  return dataPath(OVERRIDE_FILE_NAME);
}

export function loadBrandProfile() {
  const defaults = readJson(DEFAULT_BRAND_FILE, {}) || {};
  const overrides = readJson(overridePath(), {}) || {};
  const brand = deepMerge(defaults, overrides);
  brand._defaults_loaded = Boolean(defaults.name);
  brand._customized = Object.keys(overrides).length > 0;
  return brand;
}

export function saveBrandProfile(patch) {
  const safePatch = { ...(patch || {}) };
  delete safePatch._defaults_loaded;
  delete safePatch._customized;
  const current = readJson(overridePath(), {}) || {};
  const next = deepMerge(current, safePatch);
  writeJsonAtomic(overridePath(), next);
  return loadBrandProfile();
}

export function resetBrandProfile() {
  try { fs.rmSync(overridePath(), { force: true }); } catch { /* ignore */ }
  return loadBrandProfile();
}

export function resolveBrandAsset(relativeOrAbsolute) {
  if (!relativeOrAbsolute) return null;
  if (path.isAbsolute(relativeOrAbsolute) && fs.existsSync(relativeOrAbsolute)) return relativeOrAbsolute;
  const candidates = [
    path.join(STUDIO_DIR, relativeOrAbsolute),
    path.join(REPO_ROOT, relativeOrAbsolute)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function fontPath(brand = loadBrandProfile()) {
  const configured = process.env.VIDEO_STUDIO_FONT_PATH || brand?.typography?.font_file;
  const resolved = resolveBrandAsset(configured);
  if (resolved) return resolved;
  if (process.platform === 'win32') {
    for (const name of ['arialbd.ttf', 'segoeuib.ttf', 'arial.ttf']) {
      const candidate = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function logoPath(brand = loadBrandProfile()) {
  const configured = process.env.VIDEO_STUDIO_LOGO_PATH || brand?.logo?.file;
  return resolveBrandAsset(configured);
}

export function fontsDir(brand = loadBrandProfile()) {
  const f = fontPath(brand);
  return f ? path.dirname(f) : path.join(STUDIO_DIR, 'assets', 'fonts');
}

export function normalizeHex(hex, fallback = '#FF6600') {
  const value = String(hex || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`.toUpperCase();
  }
  return fallback;
}

/** ASS uses &HAABBGGRR (alpha first, BGR order). */
export function assColor(hex, alphaHex = '00') {
  const h = normalizeHex(hex).slice(1);
  const r = h.slice(0, 2), g = h.slice(2, 4), b = h.slice(4, 6);
  return `&H${alphaHex}${b}${g}${r}`.toUpperCase();
}

export function ffmpegColor(hex) {
  return `0x${normalizeHex(hex).slice(1)}`;
}

export function relativeLuminance(hex) {
  const h = normalizeHex(hex).slice(1);
  const channels = [0, 2, 4].map((idx) => parseInt(h.slice(idx, idx + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function contrastRatio(foreground, background) {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (light + 0.05) / (dark + 0.05);
}

export function brandText(brand, section, key, lang = 'nl') {
  const node = brand?.[section]?.[key];
  if (node && typeof node === 'object') return node[lang] || node.nl || node.en || '';
  return node || '';
}

export function stepLabel(brand, lang, number) {
  const labels = brand?.step_labels || {};
  const label = labels[lang] || labels.nl || 'Stap';
  return `${label} ${number}`;
}

export function renderBrandSummary(brand = loadBrandProfile()) {
  return {
    name: brand.name,
    colors: brand.colors,
    font: brand.typography.font_family,
    font_file: fontPath(brand),
    logo_file: logoPath(brand),
    intro_seconds: brand.intro?.seconds,
    outro_seconds: brand.outro?.seconds,
    customized: brand._customized
  };
}
