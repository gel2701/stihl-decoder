/**
 * Content-hash asset versioning for STIHLDecoder.nl
 *
 * Static CSS and browser JS files are served with a long-lived immutable cache
 * only when the URL carries a content version. HTML responses are rewritten
 * here so every local asset reference gets the current hash without touching
 * every template by hand.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALLOWED_PREFIXES = ['/css/', '/src/', '/components/'];
const versionCache = new Map();

function resolveAssetFile(assetPath) {
  if (!ALLOWED_PREFIXES.some((prefix) => assetPath.startsWith(prefix))) return null;
  const resolved = path.resolve(ROOT, assetPath.replace(/^\/+/, ''));
  const relative = path.relative(ROOT, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return resolved;
}

export function getAssetVersion(assetPath) {
  const filePath = resolveAssetFile(assetPath);
  if (!filePath) return null;

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const cacheKey = `${stat.size}-${Math.floor(stat.mtimeMs)}`;
    const cached = versionCache.get(assetPath);
    if (cached && cached.cacheKey === cacheKey) return cached.version;

    const version = crypto
      .createHash('sha256')
      .update(fs.readFileSync(filePath))
      .digest('hex')
      .slice(0, 12);
    versionCache.set(assetPath, { cacheKey, version });
    return version;
  } catch {
    return null;
  }
}

export function injectVersionedAssetUrls(html) {
  if (typeof html !== 'string' || !html) return html;
  return html.replace(
    /\b(href|src)="(\/(?:css|src|components)\/[^"?#]+)(?:\?[^"#]*)?"/g,
    (match, attribute, assetPath) => {
      const version = getAssetVersion(assetPath);
      return version ? `${attribute}="${assetPath}?v=${version}"` : match;
    }
  );
}
