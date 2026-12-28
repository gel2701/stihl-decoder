/**
 * Fetch the verified publication timestamp of a YouTube video from official
 * YouTube metadata. Prefers the YouTube Data API v3 snippet.publishedAt when a
 * YOUTUBE_API_KEY is configured, and falls back to the official YouTube channel
 * Atom/RSS feed (published, with timezone). No timestamp is ever guessed or
 * replaced by midnight.
 */

import { YOUTUBE_CHANNEL_ID, validateUploadDateTime } from '../components/InstructionVideo.js';

export const YOUTUBE_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`;
export const YOUTUBE_DATA_API_URL = 'https://www.googleapis.com/youtube/v3/videos';

function normalizeToUtc(value) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().replace(/\.000Z$/, 'Z');
}

export function parseYouTubeFeedPublishedAt(xml, youtubeId, { channelId = YOUTUBE_CHANNEL_ID } = {}) {
  if (typeof xml !== 'string' || !xml || !youtubeId) return null;
  const feedChannel = (xml.match(/<yt:channelId>([^<]+)<\/yt:channelId>/) || [])[1] || null;
  if (channelId && feedChannel && feedChannel !== channelId) return null;
  for (const match of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const entry = match[1];
    const entryId = (entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || null;
    if (entryId !== youtubeId) continue;
    const publishedRaw = (entry.match(/<published>([^<]+)<\/published>/) || [])[1] || null;
    const validation = validateUploadDateTime(publishedRaw);
    if (!validation.valid) return null;
    const normalized = normalizeToUtc(validation.normalized);
    return normalized ? { publishedAt: normalized, source: 'YouTube channel Atom/RSS feed (published)' } : null;
  }
  return null;
}

/**
 * Look up a single video's publication timestamp. Returns a structured result
 * and never throws; missing metadata is reported as missing, not invented.
 */
export async function fetchYouTubePublicationMetadata(youtubeId, {
  fetchImpl = fetch,
  apiKey = process.env.YOUTUBE_API_KEY || '',
  channelId = YOUTUBE_CHANNEL_ID,
  timeoutMs = 8000,
  now = () => new Date().toISOString()
} = {}) {
  const checkedAt = now();
  const id = String(youtubeId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return { found: false, status: 'missing', publishedAt: null, source: null, checkedAt, error: 'INVALID_YOUTUBE_ID' };
  }
  let apiError = null;
  if (apiKey) {
    try {
      const url = `${YOUTUBE_DATA_API_URL}?part=snippet&id=${encodeURIComponent(id)}&key=${encodeURIComponent(apiKey)}`;
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) {
        const body = await response.json();
        const raw = body?.items?.[0]?.snippet?.publishedAt;
        const validation = validateUploadDateTime(raw);
        if (validation.valid) {
          const normalized = normalizeToUtc(validation.normalized);
          if (normalized) {
            return {
              found: true,
              status: 'valid',
              publishedAt: normalized,
              source: 'YouTube Data API v3 snippet.publishedAt',
              checkedAt
            };
          }
        }
        apiError = validation.code || 'UPLOAD_DATE_INVALID';
      } else {
        apiError = `HTTP_${response.status}`;
      }
    } catch {
      apiError = 'YOUTUBE_DATA_API_UNAVAILABLE';
    }
  }
  try {
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
    const response = await fetchImpl(feedUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok) {
      const xml = await response.text();
      const found = parseYouTubeFeedPublishedAt(xml, id, { channelId });
      if (found) {
        return {
          found: true,
          status: 'valid',
          publishedAt: found.publishedAt,
          source: found.source,
          checkedAt,
          ...(apiError ? { apiError } : {})
        };
      }
      return {
        found: false,
        status: 'missing',
        publishedAt: null,
        source: 'YouTube channel Atom/RSS feed',
        checkedAt,
        error: apiError || 'VIDEO_NOT_IN_CHANNEL_FEED'
      };
    }
    return {
      found: false,
      status: 'missing',
      publishedAt: null,
      source: 'YouTube channel Atom/RSS feed',
      checkedAt,
      error: apiError || `HTTP_${response.status}`
    };
  } catch {
    return {
      found: false,
      status: 'missing',
      publishedAt: null,
      source: null,
      checkedAt,
      error: apiError || 'YOUTUBE_METADATA_UNAVAILABLE'
    };
  }
}

/**
 * Convert a fetch result into the persistent profile metadata object.
 */
export function buildPublicationMetadataRecord(result, checkedAt = new Date().toISOString()) {
  if (result?.found && result.status === 'valid' && validateUploadDateTime(result.publishedAt).valid) {
    return {
      status: 'VALID',
      published_at: normalizeToUtc(result.publishedAt),
      source: result.source || 'YouTube metadata',
      verified_at: result.checkedAt || checkedAt,
      error: null
    };
  }
  return {
    status: 'MISSING',
    published_at: null,
    source: result?.source || null,
    verified_at: result?.checkedAt || checkedAt,
    error: result?.error || 'UPLOAD_DATE_MISSING'
  };
}
