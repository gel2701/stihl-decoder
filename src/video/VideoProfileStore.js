/**
 * Persistent storage for Video Commerce state.
 *
 * The central registry stays the single source for video metadata; this module
 * only stores owner/admin additions and the monitor state on the existing
 * persistent disk (`/var/data` on Render, `data/` locally). No offer store and
 * no second affiliate engine is touched.
 */

import fs from 'node:fs';
import path from 'node:path';

import { resolveStorageRoot } from '../affiliate/AffiliateStoragePaths.js';

export const VIDEO_COMMERCE_STORAGE_DIR_NAME = 'video-commerce';

export function getVideoCommerceStorageDir(env = process.env) {
  const explicit = typeof env.VIDEO_COMMERCE_STORAGE_DIR === 'string' ? env.VIDEO_COMMERCE_STORAGE_DIR.trim() : '';
  if (explicit) return path.resolve(explicit);
  return path.join(resolveStorageRoot(env).root, VIDEO_COMMERCE_STORAGE_DIR_NAME);
}

export function getVideoProfileStorePath(env = process.env) {
  const explicit = typeof env.VIDEO_COMMERCE_PROFILE_STORE_PATH === 'string' ? env.VIDEO_COMMERCE_PROFILE_STORE_PATH.trim() : '';
  return explicit ? path.resolve(explicit) : path.join(getVideoCommerceStorageDir(env), 'video_profiles.json');
}

export function getVideoSnapshotPath(env = process.env) {
  const explicit = typeof env.VIDEO_COMMERCE_SNAPSHOT_PATH === 'string' ? env.VIDEO_COMMERCE_SNAPSHOT_PATH.trim() : '';
  return explicit ? path.resolve(explicit) : path.join(getVideoCommerceStorageDir(env), 'video_commerce_snapshot.json');
}

export function getVideoDescriptionStatePath(env = process.env) {
  const explicit = typeof env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH === 'string' ? env.VIDEO_COMMERCE_DESCRIPTION_STATE_PATH.trim() : '';
  return explicit ? path.resolve(explicit) : path.join(getVideoCommerceStorageDir(env), 'description_publication_state.json');
}

export function getVideoMonitorStatePath(env = process.env) {
  const explicit = typeof env.VIDEO_COMMERCE_MONITOR_STATE_PATH === 'string' ? env.VIDEO_COMMERCE_MONITOR_STATE_PATH.trim() : '';
  return explicit ? path.resolve(explicit) : path.join(getVideoCommerceStorageDir(env), 'video_monitor_state.json');
}

function readJson(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, filePath);
}

export function loadCustomVideoProfiles(storePath = getVideoProfileStorePath()) {
  const doc = readJson(storePath, null);
  if (!doc || typeof doc !== 'object' || !doc.profiles || typeof doc.profiles !== 'object') {
    return [];
  }
  return Object.values(doc.profiles).filter((profile) => profile && typeof profile === 'object');
}

export function saveCustomVideoProfile(profile, storePath = getVideoProfileStorePath()) {
  const existing = readJson(storePath, { schema_version: 1, profiles: {} });
  const profiles = existing && typeof existing.profiles === 'object' && existing.profiles ? existing.profiles : {};
  profiles[profile.videoKey] = profile;
  writeJsonAtomic(storePath, {
    schema_version: 1,
    updated_at: new Date().toISOString(),
    profiles
  });
  return profile;
}

export function loadDescriptionPublicationState(filePath = getVideoDescriptionStatePath()) {
  const doc = readJson(filePath, null);
  if (!doc || typeof doc !== 'object' || !doc.videos || typeof doc.videos !== 'object') {
    return { schema_version: 1, updated_at: null, videos: {} };
  }
  return { schema_version: 1, updated_at: doc.updated_at || null, videos: doc.videos };
}

export function saveDescriptionPublicationState(doc, filePath = getVideoDescriptionStatePath()) {
  const next = {
    schema_version: 1,
    updated_at: new Date().toISOString(),
    videos: doc?.videos && typeof doc.videos === 'object' ? doc.videos : {}
  };
  writeJsonAtomic(filePath, next);
  return next;
}

/**
 * Record the hash of what was exported or manually marked as published.
 * `kind` is `exported` or `published`.
 */
export function recordDescriptionState({
  videoKey,
  locale,
  hash,
  kind = 'exported',
  note = null,
  now = new Date().toISOString()
}, { filePath = getVideoDescriptionStatePath() } = {}) {
  const doc = loadDescriptionPublicationState(filePath);
  if (!doc.videos[videoKey]) doc.videos[videoKey] = {};
  if (!doc.videos[videoKey][locale]) doc.videos[videoKey][locale] = {};
  const entry = doc.videos[videoKey][locale];
  if (kind === 'published') {
    entry.published_hash = hash;
    entry.published_at = now;
    if (note) entry.published_note = String(note).slice(0, 200);
  } else {
    entry.exported_hash = hash;
    entry.exported_at = now;
  }
  entry.updated_at = now;
  return saveDescriptionPublicationState(doc, filePath);
}

export function loadVideoMonitorState(filePath = getVideoMonitorStatePath()) {
  return readJson(filePath, { schema_version: 1, last_run_at: null, last_run_day: null, videos: {} }) || {};
}

export function saveVideoMonitorState(state, filePath = getVideoMonitorStatePath()) {
  const next = { schema_version: 1, updated_at: new Date().toISOString(), ...state };
  writeJsonAtomic(filePath, next);
  return next;
}
