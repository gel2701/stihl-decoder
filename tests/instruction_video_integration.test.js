import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  INSTRUCTION_VIDEOS,
  INSTRUCTION_VIDEO_SCRIPT_ATTR,
  YOUTUBE_CHANNEL_ID,
  appendInstructionVideoJsonLd,
  buildInstructionVideoJsonLd,
  canLoadEmbed,
  deriveAfterVideoContext,
  findInstructionVideos,
  findInstructionVideosForCategory,
  findInstructionVideosForModel,
  getInstructionVideo,
  getInstructionVideoCopy,
  getInstructionVideoForModel,
  injectInstructionVideoIntoHtml,
  matchesInstructionVideo,
  normalizeInstructionVideoLocale,
  renderInstructionVideoJsonLd,
  renderInstructionVideoTriggerHtml,
  sanitizeInstructionVideoAnalyticsParams,
  validateUploadDateTime,
  validateVideoObjectMetadata
} from '../src/components/InstructionVideo.js';
import { EVENT_TYPES, WHITELISTED_METADATA_KEYS } from '../src/components/AnalyticsTracker.js';
import { CSP_POLICY } from '../src/components/SecurityHeaders.js';

process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.DE_INDEX_APPROVED = 'true';
process.env.SKIP_POSTINSTALL_SEED = '1';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function httpRequest(baseUrl, pathname, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathname, baseUrl);
    const req = http.request(url, { method, headers: { Host: url.host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function countMatches(text, regex) {
  return (text.match(regex) || []).length;
}

function extractVideoObjects(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const found = [];
  for (const block of blocks) {
    if (!block[1].includes('"VideoObject"')) continue;
    const parsed = JSON.parse(block[1]);
    const graph = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
    for (const node of graph) {
      if (node?.['@type'] === 'VideoObject') found.push(node);
    }
  }
  return found;
}

test('InstructionVideo registry: verified metadata and strict model scope', () => {
  const video = getInstructionVideo('vzwNEZ-K9QE');
  assert.ok(video, 'Video must resolve by YouTube ID');
  assert.equal(video.key, 'serial-location-ms391-ms311');
  assert.equal(video.youtubeId, 'vzwNEZ-K9QE');
  assert.equal(video.youtubeTitle, 'STIHLDecoder Serienummer MS391 MS311');
  assert.equal(video.uploadDate, '2026-12-21T23:00:10Z');
  assert.equal(video.embedUrl, 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE');
  assert.equal(video.watchUrl, 'https://www.youtube.com/shorts/vzwNEZ-K9QE');
  assert.equal(video.localThumbnailPath, '/src/assets/instruction-video-serial-ms391-ms311.jpg');
  assert.ok(fs.existsSync(path.join(rootDir, video.localThumbnailPath)), 'Local thumbnail asset must exist');
  assert.equal(video.thumbnailWidth, 1080);
  assert.equal(video.thumbnailHeight, 1920);
  assert.equal(video.thumbnailHeight / video.thumbnailWidth, 16 / 9, 'Thumbnail must keep 9:16 ratio');
  assert.deepEqual([...video.models], ['ms-391', 'ms-311'], 'Only the confirmed models may be linked');
  assert.deepEqual([...video.parts], []);
  assert.deepEqual([...video.maintenance], []);
  assert.equal(video.duration, null, 'Unverified duration must stay omitted');
  assert.equal(getInstructionVideo('does-not-exist'), null);
});

test('InstructionVideo registry: horizontal chain-selection video with verified 16:9 metadata', () => {
  const video = getInstructionVideo('2sI8UYaj0Bk');
  assert.ok(video, 'Chain video must resolve by YouTube ID');
  assert.equal(video.key, 'chain-selection-stihl');
  assert.equal(video.youtubeId, '2sI8UYaj0Bk');
  assert.equal(video.youtubeTitle, 'STIHLDecoder Juiste zaagketting kiezen');
  assert.equal(video.uploadDate, '2026-12-24T00:18:02Z');
  assert.equal(video.watchUrl, 'https://www.youtube.com/watch?v=2sI8UYaj0Bk');
  assert.equal(video.canonicalWatchUrl, 'https://www.youtube.com/watch?v=2sI8UYaj0Bk');
  assert.equal(video.embedUrl, 'https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk');
  assert.equal(video.thumbnailUrl, 'https://i.ytimg.com/vi/2sI8UYaj0Bk/maxresdefault.jpg');
  assert.equal(video.localThumbnailPath, '/src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg');
  assert.ok(fs.existsSync(path.join(rootDir, video.localThumbnailPath)), 'Local chain thumbnail asset must exist');
  assert.equal(video.thumbnailWidth, 1280);
  assert.equal(video.thumbnailHeight, 720);
  assert.equal(video.thumbnailWidth / video.thumbnailHeight, 16 / 9, 'Thumbnail must keep 16:9 ratio');
  assert.equal(video.aspectRatio, '16 / 9');
  assert.equal(video.duration, null, 'Unverified duration must stay omitted');
  assert.equal(video.inLanguage, 'nl-NL');
  assert.equal(video.hasDutchScreenText, true);
  assert.deepEqual([...video.models], [], 'Chain video is not limited to one model in model lookup');
  assert.ok(video.categories.includes('kettingzagen'));
  assert.ok(video.topics.includes('chain-selection'));
  assert.ok(getInstructionVideo('2sI8UYaj0Bk'));
  assert.ok(findInstructionVideosForCategory('kettingzagen').some((entry) => entry.key === 'chain-selection-stihl'));
  assert.ok(findInstructionVideos({ category: 'accu-kettingzagen' }).some((entry) => entry.key === 'chain-selection-stihl'));
  assert.ok(findInstructionVideosForModel('ms-260').every((entry) => entry.key === 'serial-location-ms391-ms311' ? false : true));
  assert.equal(findInstructionVideosForModel('ms-260').some((entry) => entry.key === 'chain-selection-stihl'), false, 'Model lookup stays limited to explicitly confirmed models');

  const nlCopy = getInstructionVideoCopy('nl-NL', video.key);
  assert.equal(nlCopy.triggerLabel, 'Welke zaagketting past op mijn machine?');
  assert.equal(nlCopy.followUp, 'Vind de juiste zaagketting voor jouw STIHL-machine.');
  assert.match(nlCopy.scopeNote, /niet universeel passend/i);
  assert.match(nlCopy.scopeNote, /kettingsteek/i);
  assert.match(nlCopy.scopeNote, /groefbreedte/i);
  assert.match(nlCopy.scopeNote, /aandrijfschakel/i);
  assert.match(nlCopy.scopeNote, /zaagblad/i);
  const deCopy = getInstructionVideoCopy('de-DE', video.key);
  assert.equal(deCopy.triggerLabel, 'Welche Sägekette passt auf meine Maschine?');
  assert.equal(deCopy.followUp, 'Finde die passende Sägekette für deine STIHL-Maschine.');
  assert.match(deCopy.languageNotice, /niederländische Bildschirmtexte/);
  assert.match(deCopy.scopeNote, /nicht universell/i);
});

test('InstructionVideo registry: future matching by model, part and maintenance', () => {
  assert.equal(findInstructionVideosForModel('ms-391').length, 1);
  assert.equal(findInstructionVideosForModel('MS-311').length, 1);
  assert.equal(findInstructionVideosForModel('ms-260').length, 0);
  assert.equal(getInstructionVideoForModel('ms-260'), null);

  const futureVideo = {
    key: 'future-chain-maintenance',
    models: ['ms-261', 'ms-362'],
    parts: ['1121 020 0800'],
    maintenance: ['chain-tensioning', 'air-filter'],
    topics: ['maintenance']
  };
  assert.equal(matchesInstructionVideo(futureVideo, { modelSlug: 'ms-261' }), true);
  assert.equal(matchesInstructionVideo(futureVideo, { partNumber: '11210200800' }), true);
  assert.equal(matchesInstructionVideo(futureVideo, { maintenance: 'chain-tensioning' }), true);
  assert.equal(matchesInstructionVideo(futureVideo, { maintenance: 'spark-plug' }), false);
  assert.equal(matchesInstructionVideo(futureVideo, { modelSlug: 'ms-260' }), false);
  assert.equal(matchesInstructionVideo(null, { modelSlug: 'ms-261' }), false);
  assert.ok(Object.values(INSTRUCTION_VIDEOS).every((entry) => Array.isArray(entry.parts) && Array.isArray(entry.maintenance)));
});

test('InstructionVideo triggers: NL/DE copy, vertical card, lazy facade and no autoplay', () => {
  assert.equal(normalizeInstructionVideoLocale('de'), 'de-DE');
  assert.equal(normalizeInstructionVideoLocale('nl-NL'), 'nl-NL');
  assert.equal(getInstructionVideoCopy('nl-NL').followUp, 'Serienummer gevonden? Zoek jouw machine op.');
  assert.equal(getInstructionVideoCopy('de-DE').followUpHref, '/de/seriennummer/');
  assert.match(getInstructionVideoCopy('de-DE').languageNotice, /niederländische Bildschirmtexte/);
  assert.match(getInstructionVideoCopy('nl-NL').scopeNote, /MS 391 en MS 311/);

  const nlLink = renderInstructionVideoTriggerHtml({ locale: 'nl-NL', placement: 'home_serial_search', variant: 'link' });
  assert.ok(nlLink.includes('Waar vind ik mijn serienummer?'));
  assert.ok(nlLink.includes('data-instruction-video-open="true"'));
  assert.ok(nlLink.includes('data-video-placement="home_serial_search"'));
  assert.ok(nlLink.includes('type="button"'));
  assert.ok(!nlLink.includes('<iframe'));
  assert.ok(!/autoplay\s*=\s*["']?1/i.test(nlLink));

  const deLink = renderInstructionVideoTriggerHtml({ locale: 'de-DE', placement: 'de_serial_search', variant: 'link' });
  assert.ok(deLink.includes('Wo finde ich meine Seriennummer?'));
  assert.ok(deLink.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
  assert.ok(deLink.includes('data-video-locale="de-DE"'));

  const card = renderInstructionVideoTriggerHtml({ locale: 'nl-NL', placement: 'model_page', variant: 'card', modelSlug: 'ms-391' });
  assert.ok(card.includes('class="stihl-video-card"'));
  assert.ok(card.includes('loading="lazy"'));
  assert.ok(card.includes('width="1080" height="1920"'));
  assert.ok(card.includes('data-video-aspect="9:16"'));
  assert.ok(card.includes('data-video-model="ms-391"'));
  assert.ok(card.includes('Voor andere modellen kan de locatie verschillen.'));
  assert.ok(!card.includes('<iframe'));

  const chainCard = renderInstructionVideoTriggerHtml({
    video: 'chain-selection-stihl',
    locale: 'nl-NL',
    placement: 'model_chain',
    variant: 'card',
    modelSlug: 'ms-260',
    followUpHref: '/onderdelen/?q=zaagketting&category=zaaguitrusting#parts-results'
  });
  assert.ok(chainCard.includes('stihl-video-card--landscape'));
  assert.ok(chainCard.includes('data-video-aspect="16:9"'));
  assert.ok(chainCard.includes('width="1280" height="720"'));
  assert.ok(chainCard.includes('loading="lazy"'));
  assert.ok(chainCard.includes('Welke zaagketting past op mijn machine?'));
  assert.ok(chainCard.includes('data-video-model="ms-260"'));
  assert.ok(chainCard.includes('data-video-followup-label="Vind de juiste zaagketting voor jouw STIHL-machine."'));
  assert.ok(chainCard.includes('data-video-followup-href="/onderdelen/?q=zaagketting&amp;category=zaaguitrusting#parts-results"'));
  assert.ok(chainCard.includes('niet universeel passend'));
  assert.ok(!chainCard.includes('<iframe'));
  assert.ok(!/autoplay\s*=\s*["']?1/i.test(chainCard));

  const chainDe = renderInstructionVideoTriggerHtml({ video: 'chain-selection-stihl', locale: 'de-DE', placement: 'model_chain', variant: 'card' });
  assert.ok(chainDe.includes('Welche Sägekette passt auf meine Maschine?'));
  assert.ok(chainDe.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
  assert.ok(chainDe.includes('data-video-followup-label="Finde die passende Sägekette für deine STIHL-Maschine."'));
  assert.ok(chainDe.includes('data-video-aspect="16:9"'));

  const rejectedHref = renderInstructionVideoTriggerHtml({ video: 'chain-selection-stihl', placement: 'model_chain', variant: 'card', followUpHref: 'javascript:alert(1)' });
  assert.ok(!rejectedHref.includes('javascript:'), 'Unsafe follow-up href must be rejected');
});

test('InstructionVideo uploadDate validation: full ISO 8601 timestamp with timezone is required and invalid VideoObjects are blocked', () => {
  assert.equal(YOUTUBE_CHANNEL_ID, 'UCRpgQkqBA26f1KwNw6IMyog');
  for (const key of Object.keys(INSTRUCTION_VIDEOS)) {
    const video = INSTRUCTION_VIDEOS[key];
    assert.match(video.uploadDate, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, `${key} must have a full UTC timestamp`);
    assert.equal(validateUploadDateTime(video.uploadDate).valid, true, `${key} uploadDate must be valid`);
    const validation = validateVideoObjectMetadata(video);
    assert.equal(validation.valid, true, `${key} must have complete VideoObject metadata: ${JSON.stringify(validation.errors)}`);
    assert.equal(validation.upload_date_status, 'VALID');
    const nl = renderInstructionVideoJsonLd({ video: key, locale: 'nl-NL' });
    const de = renderInstructionVideoJsonLd({ video: key, locale: 'de-DE' });
    assert.ok(nl && de, `${key} must render NL and DE VideoObjects`);
    assert.equal(nl.uploadDate, video.uploadDate, `${key} must reuse the same NL uploadDate`);
    assert.equal(de.uploadDate, video.uploadDate, `${key} must reuse the same DE uploadDate`);
    assert.ok(nl.name && nl.thumbnailUrl?.length === 1 && nl.embedUrl);
    assert.ok(!('duration' in nl) && !('duration' in de), 'No unverified duration may be added');
  }

  assert.equal(validateUploadDateTime('2026-12-24T20:27:10Z').valid, true);
  assert.equal(validateUploadDateTime('2026-12-25T01:27:10+01:00').valid, true);
  assert.equal(validateUploadDateTime('2026-12-24').code, 'UPLOAD_DATE_TIMEZONE_MISSING');
  assert.equal(validateUploadDateTime('2026-12-24T20:27:10').code, 'UPLOAD_DATE_TIMEZONE_MISSING');
  assert.equal(validateUploadDateTime('2026-02-30T20:27:10Z').code, 'UPLOAD_DATE_INVALID');
  assert.equal(validateUploadDateTime('2026-13-01T00:00:00Z').code, 'UPLOAD_DATE_INVALID');
  assert.equal(validateUploadDateTime('2026-12-24T25:00:00Z').code, 'UPLOAD_DATE_INVALID');
  assert.equal(validateUploadDateTime('2026-12-24T20:27:10+25:00').code, 'UPLOAD_DATE_INVALID');
  assert.equal(validateUploadDateTime('').code, 'UPLOAD_DATE_MISSING');
  assert.equal(validateUploadDateTime(null).code, 'UPLOAD_DATE_MISSING');

  const base = INSTRUCTION_VIDEOS['chain-selection-stihl'];
  assert.ok(buildInstructionVideoJsonLd(base, 'nl-NL'));
  assert.equal(buildInstructionVideoJsonLd({ ...base, uploadDate: '2026-12-24' }, 'nl-NL'), null, 'date-only uploadDate must block VideoObject');
  assert.equal(buildInstructionVideoJsonLd({ ...base, uploadDate: '' }, 'nl-NL'), null, 'missing uploadDate must block VideoObject');
  assert.equal(buildInstructionVideoJsonLd({ ...base, uploadDate: '2026-02-30T12:00:00Z' }, 'nl-NL'), null, 'invalid date must block VideoObject');
  assert.equal(buildInstructionVideoJsonLd({ ...base, embedUrl: 'https://www.youtube.com/embed/wrongID1234' }, 'nl-NL'), null, 'wrong embedUrl must block VideoObject');
  assert.equal(buildInstructionVideoJsonLd({ ...base, youtubeTitle: '' }, 'nl-NL'), null, 'missing name must block VideoObject');
  assert.equal(buildInstructionVideoJsonLd({ ...base, thumbnailUrl: '' }, 'nl-NL'), null, 'missing thumbnailUrl must block VideoObject');
  const graph = { '@context': 'https://schema.org', '@graph': [] };
  appendInstructionVideoJsonLd(graph, { video: 'unknown-video', locale: 'nl-NL' });
  assert.equal(graph['@graph'].length, 0, 'Unknown or invalid video must not add a VideoObject');

  const missing = validateVideoObjectMetadata({ ...base, uploadDate: undefined });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.some((error) => error.code === 'UPLOAD_DATE_MISSING'));
  assert.equal(missing.upload_date_status, 'MISSING');
  const noTimezone = validateVideoObjectMetadata({ ...base, uploadDate: '2026-12-24T00:18:02' });
  assert.equal(noTimezone.valid, false);
  assert.ok(noTimezone.errors.some((error) => error.code === 'UPLOAD_DATE_TIMEZONE_MISSING'));
  assert.equal(noTimezone.upload_date_status, 'INVALID');
  const badEmbed = validateVideoObjectMetadata({ ...base, embedUrl: 'https://example.com/embed/2sI8UYaj0Bk' });
  assert.ok(badEmbed.errors.some((error) => error.code === 'EMBED_URL_INVALID'));
  const missingName = validateVideoObjectMetadata({ ...base, youtubeTitle: ' ' });
  assert.ok(missingName.errors.some((error) => error.code === 'NAME_MISSING'));
  const missingThumb = validateVideoObjectMetadata({ ...base, thumbnailUrl: null });
  assert.ok(missingThumb.errors.some((error) => error.code === 'THUMBNAIL_URL_MISSING'));
});

test('InstructionVideo structured data: VideoObject with verified metadata only', () => {
  const data = renderInstructionVideoJsonLd({ locale: 'nl-NL' });
  assert.equal(data['@context'], 'https://schema.org');
  assert.equal(data['@type'], 'VideoObject');
  assert.equal(data.name, 'STIHLDecoder Serienummer MS391 MS311');
  assert.deepEqual(data.thumbnailUrl, ['https://i.ytimg.com/vi/vzwNEZ-K9QE/oar2.jpg']);
  assert.equal(data.uploadDate, '2026-12-21T23:00:10Z');
  assert.equal(data.embedUrl, 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE');
  assert.equal(data.inLanguage, 'nl-NL');
  assert.equal(data.duration, undefined, 'No unverified duration in structured data');
  assert.deepEqual(data.about.map((entry) => entry.name), ['STIHL MS 391', 'STIHL MS 311']);

  const deData = renderInstructionVideoJsonLd({ locale: 'de-DE' });
  assert.match(deData.description, /niederländische Bildschirmtexte/);
  assert.equal(deData.uploadDate, '2026-12-21T23:00:10Z');

  const graph = { '@context': 'https://schema.org', '@graph': [] };
  appendInstructionVideoJsonLd(graph, { locale: 'nl-NL' });
  appendInstructionVideoJsonLd(graph, { locale: 'nl-NL' });
  assert.equal(graph['@graph'].length, 1, 'Appending twice must not duplicate the VideoObject');
});

test('InstructionVideo chain structured data: verified horizontal VideoObject and NL/DE descriptions', () => {
  const chain = renderInstructionVideoJsonLd({ video: 'chain-selection-stihl', locale: 'nl-NL' });
  assert.equal(chain['@type'], 'VideoObject');
  assert.equal(chain.name, 'STIHLDecoder Juiste zaagketting kiezen');
  assert.deepEqual(chain.thumbnailUrl, ['https://i.ytimg.com/vi/2sI8UYaj0Bk/maxresdefault.jpg']);
  assert.equal(chain.uploadDate, '2026-12-24T00:18:02Z');
  assert.equal(chain.embedUrl, 'https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk');
  assert.equal(chain.url, 'https://www.youtube.com/watch?v=2sI8UYaj0Bk');
  assert.equal(chain.inLanguage, 'nl-NL');
  assert.equal(chain.duration, undefined, 'No unverified duration in structured data');
  assert.match(chain.description, /kettingsteek/i);
  assert.match(chain.description, /groefbreedte/i);
  assert.match(chain.description, /niet universeel toepasbaar/i);
  assert.deepEqual(chain.about.map((entry) => entry.name), ['STIHL kettingzagen en zaagkettingen']);
  assert.notEqual(chain['@id'], renderInstructionVideoJsonLd({ locale: 'nl-NL' })['@id'], 'Each video needs a unique @id');

  const chainDe = renderInstructionVideoJsonLd({ video: 'chain-selection-stihl', locale: 'de-DE' });
  assert.match(chainDe.description, /niederländische Bildschirmtexte/);
  assert.match(chainDe.description, /nicht universell/);
  assert.equal(chainDe.uploadDate, '2026-12-24T00:18:02Z');

  const graph = { '@context': 'https://schema.org', '@graph': [] };
  appendInstructionVideoJsonLd(graph, { locale: 'de-DE' });
  appendInstructionVideoJsonLd(graph, { video: 'chain-selection-stihl', locale: 'de-DE' });
  appendInstructionVideoJsonLd(graph, { video: 'chain-selection-stihl', locale: 'de-DE' });
  assert.equal(graph['@graph'].length, 2, 'Both distinct videos must be present once');
  assert.equal(new Set(graph['@graph'].map((entry) => entry['@id'])).size, 2);

  const plain = { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Onderdelen', url: 'https://www.stihldecoder.nl/onderdelen/' };
  appendInstructionVideoJsonLd(plain, { video: 'chain-selection-stihl', locale: 'nl-NL' });
  assert.equal(plain['@type'], undefined, 'Plain JSON-LD is moved into an @graph when a VideoObject is added');
  assert.equal(plain['@graph'].length, 2);
  assert.equal(plain['@graph'][0]['@type'], 'WebPage');
  assert.equal(plain['@graph'][1]['@type'], 'VideoObject');
});

test('InstructionVideo analytics: allowlist strips serial numbers and supports after-video context', () => {
  assert.equal(EVENT_TYPES.INSTRUCTION_VIDEO_OPEN, 'instruction_video_open');
  assert.equal(EVENT_TYPES.INSTRUCTION_VIDEO_START, 'instruction_video_start');
  assert.equal(EVENT_TYPES.INSTRUCTION_VIDEO_FOLLOWUP_CLICK, 'instruction_video_followup_click');
  assert.equal(EVENT_TYPES.SERIAL_SEARCH_AFTER_VIDEO, 'serial_search_after_video');
  assert.equal(EVENT_TYPES.PART_SEARCH_AFTER_VIDEO, 'part_search_after_video');
  for (const key of ['video_id', 'video_key', 'video_placement', 'after_video']) {
    assert.ok(WHITELISTED_METADATA_KEYS.includes(key), `${key} must be whitelisted`);
  }

  const safe = sanitizeInstructionVideoAnalyticsParams({
    video_id: 'vzwNEZ-K9QE',
    video_key: 'serial-location-ms391-ms311',
    video_placement: 'home_serial_search',
    after_video: true,
    serial_number: '184592301',
    serial: '184592301',
    query: '184592301',
    notes: 'geheime notitie'
  });
  assert.deepEqual(safe, {
    video_id: 'vzwNEZ-K9QE',
    video_key: 'serial-location-ms391-ms311',
    video_placement: 'home_serial_search',
    after_video: true
  });
  const serialized = JSON.stringify(safe);
  assert.ok(!serialized.includes('184592301'));
  assert.ok(!('serial_number' in safe) && !('serial' in safe) && !('query' in safe));

  const now = 1_800_000_000_000;
  const context = deriveAfterVideoContext({
    video_id: 'vzwNEZ-K9QE',
    video_key: 'serial-location-ms391-ms311',
    video_placement: 'model_page',
    started_at: now - 60_000,
    serial_number: '184592301'
  }, now);
  assert.deepEqual(context, {
    video_id: 'vzwNEZ-K9QE',
    video_key: 'serial-location-ms391-ms311',
    video_placement: 'model_page',
    after_video: true
  });
  assert.ok(!JSON.stringify(context).includes('184592301'));
  assert.equal(deriveAfterVideoContext({ video_id: 'x', started_at: now - (31 * 60 * 1000) }, now), null);
  assert.equal(deriveAfterVideoContext(null, now), null);
});

test('InstructionVideo consent and lazy loading contract', () => {
  assert.equal(canLoadEmbed('denied'), false);
  assert.equal(canLoadEmbed('granted'), true);
  assert.equal(canLoadEmbed(null), true, 'No stored choice: explicit click loads the player');
  assert.equal(canLoadEmbed(undefined), true);

  const source = fs.readFileSync(path.join(rootDir, 'src/components/InstructionVideo.js'), 'utf8');
  assert.ok(source.includes('https://www.youtube-nocookie.com/embed/'));
  assert.ok(source.includes('autoplay=0'));
  assert.ok(!/autoplay=1/.test(source), 'Component must never request autoplay');
  assert.ok(source.includes("target.closest('[data-instruction-video-open]')"));
  assert.ok(source.includes("document.createElement('iframe')"));
  assert.ok(source.includes('readConsent()'));
  assert.ok(source.includes('if (!canLoadEmbed('), 'Player loader must check consent');
  assert.ok(source.includes('window.trackStihlEvent(eventName, safe)'));
  assert.ok(source.includes('serial_search_after_video'));
  assert.ok(source.includes('part_search_after_video'));
  assert.ok(source.includes('instruction_video_followup_click'));
  assert.ok(source.includes('getAfterVideoContext'));
});

test('InstructionVideo static injection is idempotent and leaves no iframe in HTML', () => {
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const injected = injectInstructionVideoIntoHtml(indexHtml);
  assert.ok(injected.includes('Waar vind ik mijn serienummer?'));
  assert.ok(injected.includes('data-video-placement="home_serial_search"'));
  assert.ok(injected.includes(`<script type="module" src="/src/components/InstructionVideo.js`));
  assert.ok(injected.includes(`${INSTRUCTION_VIDEO_SCRIPT_ATTR}="1"`));
  assert.ok(injected.includes('href="/css/instruction-video.css'));
  assert.ok(injected.includes('data-stihl-instruction-video-css="1"'));
  assert.ok(injected.includes('"VideoObject"'));
  assert.ok(injected.includes('2026-12-21T23:00:10Z'));
  assert.ok(!injected.includes('<!--STIHL_INSTRUCTION_VIDEO_JSONLD-->'));
  assert.ok(!injected.includes('<iframe'));
  assert.ok(!/autoplay\s*=\s*["']?1/i.test(injected));

  const twice = injectInstructionVideoIntoHtml(injected);
  assert.equal(twice, injected, 'Injection must be idempotent');
  assert.equal(countMatches(twice, /data-stihl-instruction-video="1"/g), 1);
  assert.equal(countMatches(twice, /data-stihl-instruction-video-css="1"/g), 1);
});

test('InstructionVideo CSP allows only the privacy-enhanced YouTube frame', () => {
  assert.ok(CSP_POLICY.includes('frame-src https://www.youtube-nocookie.com'));
  assert.ok(!CSP_POLICY.includes('frame-src https://www.youtube.com'));
});

test('HTTP pages: every required placement appears once, NL and DE, with working assets', async () => {
  const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
  database.public_evidence = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'public_evidence_facts.json'), 'utf8'));

  const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
  const { renderGermanModelPage, renderGermanDecoderPage, renderGermanPassportPage } = await import('../src/components/de/GermanPages.js');

  const modelFor = (slug) => database.models.find((model) => (model.slug || String(model.id || '').replace(/_/g, '-')) === slug);
  for (const slug of ['ms-391', 'ms-311']) {
    const model = modelFor(slug);
    assert.ok(model, `${slug} must exist in the canonical database`);
    const nl = renderModelPageHtml(model, database);
    assert.equal(countMatches(nl, /data-instruction-video-open="true"/g), 3, `NL ${slug} must show serial + chain + cold/warm video once each`);
    assert.equal(countMatches(nl, /data-video-key="serial-location-ms391-ms311"/g), 1);
    assert.equal(countMatches(nl, /data-video-key="chain-selection-stihl"/g), 1);
    assert.equal(countMatches(nl, /data-video-key="cold-warm-start-stihl"/g), 1);
    assert.equal(countMatches(nl, /data-video-key="start-causes-stihl"/g), 0, 'Model page uses the compact cold/warm video only');
    assert.ok(nl.includes('data-video-placement="model_page"'));
    assert.ok(nl.includes('data-video-placement="model_chain"'));
    assert.ok(nl.includes('data-video-placement="model_start"'));
    assert.ok(nl.includes('Video: koud en warm starten'));
    assert.ok(nl.includes('Voor andere modellen kan de locatie verschillen.'));
    assert.ok(nl.includes('Welke zaagketting past op mijn machine?'));
    const nlVideos = extractVideoObjects(nl);
    assert.equal(nlVideos.length, 3);
    assert.deepEqual(new Set(nlVideos.map((video) => video.name)), new Set(['STIHLDecoder Serienummer MS391 MS311', 'STIHLDecoder Juiste zaagketting kiezen', 'STIHLDecoder Kettingzaag koud en warm starten instructie']));
    assert.equal(new Set(nlVideos.map((video) => video['@id'])).size, 3);
    assert.ok(!nl.includes('<iframe'));

    const de = renderGermanModelPage(model, database);
    assert.equal(countMatches(de, /data-instruction-video-open="true"/g), 3, `DE ${slug} must show serial + chain + cold/warm video once each`);
    assert.equal(countMatches(de, /data-video-key="serial-location-ms391-ms311"/g), 1);
    assert.equal(countMatches(de, /data-video-key="chain-selection-stihl"/g), 1);
    assert.equal(countMatches(de, /data-video-key="cold-warm-start-stihl"/g), 1);
    assert.equal(countMatches(de, /data-video-key="start-causes-stihl"/g), 0);
    assert.ok(de.includes('Wo finde ich meine Seriennummer?'));
    assert.ok(de.includes('Welche Sägekette passt auf meine Maschine?'));
    assert.ok(de.includes('Video: Kalt- und Warmstart'));
    assert.ok(de.includes('data-video-placement="model_chain"'));
    assert.ok(de.includes('data-video-placement="model_start"'));
    assert.ok(de.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
    assert.ok(!de.includes('/stihl-paspoort/'), 'DE model page must not contain NL passport links');
    assert.equal(extractVideoObjects(de).length, 3);
    assert.ok(!de.includes('<iframe'));
  }

  const nlOther = renderModelPageHtml(modelFor('ms-260'), database);
  assert.equal(countMatches(nlOther, /data-instruction-video-open="true"/g), 2, 'MS 260 must show the chain + cold/warm video');
  assert.equal(countMatches(nlOther, /data-video-key="serial-location-ms391-ms311"/g), 0, 'MS 260 must not show the serial video');
  assert.equal(countMatches(nlOther, /data-video-key="chain-selection-stihl"/g), 1);
  assert.equal(countMatches(nlOther, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.ok(nlOther.includes('data-video-placement="model_start"'));
  assert.ok(nlOther.includes('Welke zaagketting past op mijn machine?'));
  const nlOtherVideos = extractVideoObjects(nlOther);
  assert.equal(nlOtherVideos.length, 2);
  const nlOtherChain = nlOtherVideos.find((video) => video.name === 'STIHLDecoder Juiste zaagketting kiezen');
  assert.ok(nlOtherChain, 'MS 260 must keep the chain VideoObject');
  assert.equal(nlOtherChain.uploadDate, '2026-12-24T00:18:02Z');
  const nlOtherCold = nlOtherVideos.find((video) => video.name === 'STIHLDecoder Kettingzaag koud en warm starten instructie');
  assert.ok(nlOtherCold, 'MS 260 must include the cold/warm VideoObject');
  assert.equal(nlOtherCold.uploadDate, '2026-12-24T00:54:45Z');

  const deOther = renderGermanModelPage(modelFor('ms-260'), database);
  assert.equal(countMatches(deOther, /data-instruction-video-open="true"/g), 2, 'DE MS 260 must show the chain + cold/warm video');
  assert.equal(countMatches(deOther, /data-video-key="serial-location-ms391-ms311"/g), 0, 'DE MS 260 must not show the serial video');
  assert.equal(countMatches(deOther, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.ok(deOther.includes('data-video-placement="model_start"'));
  assert.ok(deOther.includes('Welche Sägekette passt auf meine Maschine?'));
  assert.ok(deOther.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
  assert.equal(extractVideoObjects(deOther).length, 2);

  const nonChainsaw = renderModelPageHtml(modelFor('fs-38'), database);
  assert.equal(countMatches(nonChainsaw, /data-instruction-video-open="true"/g), 0, 'Non-chainsaw model must not show chain video');
  assert.equal(extractVideoObjects(nonChainsaw).length, 0);
  const polePruner = renderModelPageHtml(modelFor('ht-56'), database);
  assert.equal(countMatches(polePruner, /data-instruction-video-open="true"/g), 0, 'Pole pruner must not show the chainsaw chain video');
  assert.equal(extractVideoObjects(polePruner).length, 0);
  const pruningSaw = renderModelPageHtml(modelFor('gta-26'), database);
  assert.equal(countMatches(pruningSaw, /data-instruction-video-open="true"/g), 0, 'Pruning saw must not show the chainsaw chain video');
  assert.equal(extractVideoObjects(pruningSaw).length, 0);

  const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
  const nlParts = renderModelPartsPageHtml(modelFor('ms-260'), database);
  assert.equal(countMatches(nlParts, /data-instruction-video-open="true"/g), 2);
  assert.ok(nlParts.includes('data-video-placement="model_parts_chain"'));
  assert.ok(nlParts.includes('data-video-placement="model_parts_start"'));
  assert.ok(nlParts.includes('data-video-key="chain-selection-stihl"'));
  assert.equal(countMatches(nlParts, /data-video-key="start-causes-stihl"/g), 1);
  assert.ok(nlParts.includes('Video: 6 oorzaken bij startproblemen'));
  assert.ok(nlParts.includes('data-video-followup-href="#chain-parts"') || /data-video-followup-href="#section-\d+"/.test(nlParts));
  assert.ok(nlParts.includes('data-video-followup-href="/gidsen/stihl-kettingzaag-start-niet/?model=ms-260#diagnose"'), 'Model parts start video must keep the selected model');
  assert.equal(extractVideoObjects(nlParts).length, 2);
  assert.ok(!nlParts.includes('<iframe'));
  const nonChainsawParts = renderModelPartsPageHtml(modelFor('fs-38'), database);
  assert.equal(countMatches(nonChainsawParts, /data-instruction-video-open="true"/g), 0);
  assert.equal(extractVideoObjects(nonChainsawParts).length, 0);

  const deDecoder = renderGermanDecoderPage(database);
  assert.equal(countMatches(deDecoder, /data-instruction-video-open="true"/g), 1);
  assert.ok(deDecoder.includes('data-video-placement="de_serial_search"'));
  assert.ok(deDecoder.includes('niederländische Bildschirmtexte'));
  assert.equal(extractVideoObjects(deDecoder).length, 1);

  const dePassport = renderGermanPassportPage(database);
  assert.equal(countMatches(dePassport, /data-instruction-video-open="true"/g), 4, 'DE passport shows serial + chain + both start video triggers once each');
  assert.equal(countMatches(dePassport, /data-video-key="serial-location-ms391-ms311"/g), 1);
  assert.equal(countMatches(dePassport, /data-video-key="chain-selection-stihl"/g), 1);
  assert.equal(countMatches(dePassport, /data-video-key="start-causes-stihl"/g), 1);
  assert.equal(countMatches(dePassport, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.ok(dePassport.includes('data-video-placement="passport_add_machine"'));
  assert.ok(dePassport.includes('data-video-placement="machinegarage_chain"'));
  assert.equal(countMatches(dePassport, /data-video-placement="machinegarage_start"/g), 2);
  assert.ok(dePassport.includes('Video: 6 Ursachen bei Startproblemen'));
  assert.ok(dePassport.includes('Video: Kalt- und Warmstart'));
  assert.ok(dePassport.includes('Welche Sägekette passt auf meine Maschine?'));
  assert.ok(dePassport.includes('niederländische Bildschirmtexte'));
  assert.equal(extractVideoObjects(dePassport).length, 4);
  assert.equal(new Set(extractVideoObjects(dePassport).map((video) => video['@id'])).size, 4);
  assert.ok(!dePassport.includes('/stihl-paspoort/#maak='));

  const { server } = await import('../server.js');
  const addr = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const serialName = 'STIHLDecoder Serienummer MS391 MS311';
    const chainName = 'STIHLDecoder Juiste zaagketting kiezen';
    const startCausesName = 'STIHLDecoder Kettingzaag start niet 6 oorzaken';
    const coldWarmName = 'STIHLDecoder Kettingzaag koud en warm starten instructie';
    const pageExpectations = [
      { route: '/', videos: ['serial'], serialPlacement: 'home_serial_search', serialLabel: 'Waar vind ik mijn serienummer?' },
      { route: '/de/seriennummer/', videos: ['serial'], de: true, serialPlacement: 'de_serial_search', serialLabel: 'Wo finde ich meine Seriennummer?' },
      { route: '/stihl-paspoort/', videos: ['serial', 'chain', 'startCauses', 'coldWarm'], serialPlacement: 'passport_add_machine', serialLabel: 'Waar vind ik mijn serienummer?', chainPlacement: 'machinegarage_chain', chainLabel: 'Welke zaagketting past op mijn machine?', startPlacement: 'machinegarage_start', startCausesLabel: 'Video: 6 oorzaken bij startproblemen', coldWarmLabel: 'Video: koud en warm starten' },
      { route: '/de/maschinenpass/', videos: ['serial', 'chain', 'startCauses', 'coldWarm'], de: true, serialPlacement: 'passport_add_machine', serialLabel: 'Wo finde ich meine Seriennummer?', chainPlacement: 'machinegarage_chain', chainLabel: 'Welche Sägekette passt auf meine Maschine?', startPlacement: 'machinegarage_start', startCausesLabel: 'Video: 6 Ursachen bei Startproblemen', coldWarmLabel: 'Video: Kalt- und Warmstart' },
      { route: '/de/meine-maschinen/', videos: ['serial', 'chain', 'startCauses', 'coldWarm'], de: true, serialPlacement: 'passport_add_machine', serialLabel: 'Wo finde ich meine Seriennummer?', chainPlacement: 'machinegarage_chain', chainLabel: 'Welche Sägekette passt auf meine Maschine?', startPlacement: 'machinegarage_start', startCausesLabel: 'Video: 6 Ursachen bei Startproblemen', coldWarmLabel: 'Video: Kalt- und Warmstart' },
      { route: '/kettingzagen/ms-391/', videos: ['serial', 'chain', 'coldWarm'], serialPlacement: 'model_page', serialLabel: 'Waar vind ik mijn serienummer?', chainPlacement: 'model_chain', chainLabel: 'Welke zaagketting past op mijn machine?', startPlacement: 'model_start', coldWarmLabel: 'Video: koud en warm starten' },
      { route: '/kettingzagen/ms-311/', videos: ['serial', 'chain', 'coldWarm'], serialPlacement: 'model_page', serialLabel: 'Waar vind ik mijn serienummer?', chainPlacement: 'model_chain', chainLabel: 'Welke zaagketting past op mijn machine?', startPlacement: 'model_start', coldWarmLabel: 'Video: koud en warm starten' },
      { route: '/de/kettingzagen/ms-391/', videos: ['serial', 'chain', 'coldWarm'], de: true, serialPlacement: 'model_page', serialLabel: 'Wo finde ich meine Seriennummer?', chainPlacement: 'model_chain', chainLabel: 'Welche Sägekette passt auf meine Maschine?', startPlacement: 'model_start', coldWarmLabel: 'Video: Kalt- und Warmstart' },
      { route: '/de/kettingzagen/ms-311/', videos: ['serial', 'chain', 'coldWarm'], de: true, serialPlacement: 'model_page', serialLabel: 'Wo finde ich meine Seriennummer?', chainPlacement: 'model_chain', chainLabel: 'Welche Sägekette passt auf meine Maschine?', startPlacement: 'model_start', coldWarmLabel: 'Video: Kalt- und Warmstart' },
      { route: '/gidsen/serienummer-locaties/', videos: ['serial'], serialPlacement: 'serial_location_guide', serialLabel: 'Waar vind ik mijn serienummer?' }
    ];

    for (const expected of pageExpectations) {
      const { route } = expected;
      const response = await httpRequest(baseUrl, route);
      assert.equal(response.status, 200, `${route} must return 200`);
      const html = response.text;
      assert.equal(countMatches(html, /data-instruction-video-open="true"/g), expected.videos.length, `${route} must contain one trigger per expected video`);
      assert.equal(countMatches(html, /data-video-key="serial-location-ms391-ms311"/g), expected.videos.includes('serial') ? 1 : 0);
      assert.equal(countMatches(html, /data-video-key="chain-selection-stihl"/g), expected.videos.includes('chain') ? 1 : 0);
      assert.equal(countMatches(html, /data-video-key="start-causes-stihl"/g), expected.videos.includes('startCauses') ? 1 : 0);
      assert.equal(countMatches(html, /data-video-key="cold-warm-start-stihl"/g), expected.videos.includes('coldWarm') ? 1 : 0);
      if (expected.videos.includes('serial')) {
        assert.ok(html.includes(`data-video-placement="${expected.serialPlacement}"`), `${route} serial placement mismatch`);
        assert.ok(html.includes(expected.serialLabel), `${route} missing visible serial trigger label`);
      }
      if (expected.videos.includes('chain')) {
        assert.ok(html.includes(`data-video-placement="${expected.chainPlacement}"`), `${route} chain placement mismatch`);
        assert.ok(html.includes(expected.chainLabel), `${route} missing visible chain trigger label`);
        assert.ok(html.includes('Vind de juiste zaagketting voor jouw STIHL-machine.') || html.includes('Finde die passende Sägekette für deine STIHL-Maschine.'));
        assert.ok(html.includes('data-video-aspect="16:9"'), `${route} chain trigger must render 16:9 facade`);
        assert.ok(html.includes('width="1280" height="720"'), `${route} chain thumbnail must keep explicit dimensions`);
      }
      if (expected.videos.includes('startCauses') || expected.videos.includes('coldWarm')) {
        assert.ok(html.includes(`data-video-placement="${expected.startPlacement}"`), `${route} start video placement mismatch`);
      }
      if (expected.videos.includes('startCauses')) {
        assert.ok(html.includes(expected.startCausesLabel), `${route} missing visible start causes trigger label`);
      }
      if (expected.videos.includes('coldWarm')) {
        assert.ok(html.includes(expected.coldWarmLabel), `${route} missing visible cold/warm trigger label`);
      }
      assert.ok(html.includes('src="/src/components/InstructionVideo.js'), `${route} missing central module script`);
      assert.ok(countMatches(html, /data-stihl-instruction-video="1"/g) === 1, `${route} module script must be included once`);
      assert.ok(html.includes('href="/css/instruction-video.css'), `${route} missing central video stylesheet`);
      assert.ok(countMatches(html, /data-stihl-instruction-video-css="1"/g) === 1, `${route} stylesheet must be included once`);
      assert.ok(!html.includes('<iframe'), `${route} must not render an iframe on page load`);
      assert.ok(!/autoplay\s*=\s*["']?1/i.test(html), `${route} must not request autoplay`);
      assert.ok(/frame-src https:\/\/www\.youtube-nocookie\.com/.test(response.headers['content-security-policy'] || CSP_POLICY), `${route} CSP missing frame-src`);
      if (expected.de) {
        assert.ok(html.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'), `${route} missing DE screen-text notice`);
      }
      const videoObjects = extractVideoObjects(html);
      assert.equal(videoObjects.length, expected.videos.length, `${route} VideoObject count mismatch`);
      assert.equal(new Set(videoObjects.map((video) => video['@id'])).size, expected.videos.length, `${route} VideoObject @id must be unique`);
      for (const videoObject of videoObjects) {
        assert.equal(validateUploadDateTime(videoObject.uploadDate).valid, true, `${route} uploadDate must be a full timestamp with timezone`);
        assert.ok(videoObject.name && videoObject.thumbnailUrl?.length > 0, `${route} VideoObject needs name and thumbnailUrl`);
        assert.match(videoObject.embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}$/, `${route} embedUrl must match the nocookie embed`);
        assert.ok(!('duration' in videoObject), `${route} must not include unverified duration`);
      }
      const names = videoObjects.map((video) => video.name);
      if (expected.videos.includes('serial')) {
        const serialVideo = videoObjects.find((video) => video.name === serialName);
        assert.ok(serialVideo, `${route} missing serial VideoObject`);
        assert.equal(serialVideo.uploadDate, '2026-12-21T23:00:10Z');
        assert.equal(serialVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE');
        assert.equal(serialVideo.inLanguage, 'nl-NL');
        assert.ok(!JSON.stringify(serialVideo).includes('"duration"'));
      }
      if (expected.videos.includes('chain')) {
        const chainVideo = videoObjects.find((video) => video.name === chainName);
        assert.ok(chainVideo, `${route} missing chain VideoObject`);
        assert.equal(chainVideo.uploadDate, '2026-12-24T00:18:02Z');
        assert.equal(chainVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk');
        assert.deepEqual(chainVideo.thumbnailUrl, ['https://i.ytimg.com/vi/2sI8UYaj0Bk/maxresdefault.jpg']);
        assert.equal(chainVideo.inLanguage, 'nl-NL');
        assert.ok(!JSON.stringify(chainVideo).includes('"duration"'));
      }
      if (expected.videos.includes('startCauses')) {
        const startVideo = videoObjects.find((video) => video.name === startCausesName);
        assert.ok(startVideo, `${route} missing start causes VideoObject`);
        assert.equal(startVideo.uploadDate, '2026-12-24T18:02:30Z');
        assert.equal(startVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/x_5tzX4gI0g');
        assert.deepEqual(startVideo.thumbnailUrl, ['https://i.ytimg.com/vi/x_5tzX4gI0g/maxresdefault.jpg']);
        assert.equal(startVideo.inLanguage, 'nl-NL');
        assert.ok(!JSON.stringify(startVideo).includes('"duration"'));
      }
      if (expected.videos.includes('coldWarm')) {
        const coldVideo = videoObjects.find((video) => video.name === coldWarmName);
        assert.ok(coldVideo, `${route} missing cold/warm VideoObject`);
        assert.equal(coldVideo.uploadDate, '2026-12-24T00:54:45Z');
        assert.equal(coldVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/izA9L2ynIGw');
        assert.deepEqual(coldVideo.thumbnailUrl, ['https://i.ytimg.com/vi/izA9L2ynIGw/maxresdefault.jpg']);
        assert.equal(coldVideo.inLanguage, 'nl-NL');
        assert.ok(!JSON.stringify(coldVideo).includes('"duration"'));
      }
      assert.equal(names.length, expected.videos.length);
    }

    const chainContextExpectations = [
      { route: '/kettingzagen/ms-260/', videos: 2, placement: 'model_chain', label: 'Welke zaagketting past op mijn machine?', startKey: 'cold-warm-start-stihl', startPlacement: 'model_start', startLabel: 'Video: koud en warm starten' },
      { route: '/de/kettingzagen/ms-260/', de: true, videos: 2, placement: 'model_chain', label: 'Welche Sägekette passt auf meine Maschine?', startKey: 'cold-warm-start-stihl', startPlacement: 'model_start', startLabel: 'Video: Kalt- und Warmstart' },
      { route: '/kettingzagen/ms-260/onderdelen/', videos: 2, placement: 'model_parts_chain', label: 'Welke zaagketting past op mijn machine?', startKey: 'start-causes-stihl', startPlacement: 'model_parts_start', startLabel: 'Video: 6 oorzaken bij startproblemen' },
      { route: '/de/kettingzagen/ms-260/ersatzteile/', de: true, videos: 2, placement: 'model_parts_chain', label: 'Welche Sägekette passt auf meine Maschine?', startKey: 'start-causes-stihl', startPlacement: 'model_parts_start', startLabel: 'Video: 6 Ursachen bei Startproblemen' },
      { route: '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen', videos: 1, placement: 'parts_chain_finder', label: 'Welke zaagketting past op mijn machine?' }
    ];
    for (const expected of chainContextExpectations) {
      const { route } = expected;
      const response = await httpRequest(baseUrl, route);
      assert.equal(response.status, 200, `${route} must return 200`);
      const html = response.text;
      assert.equal(countMatches(html, /data-instruction-video-open="true"/g), expected.videos, `${route} must show the expected contextual videos once each`);
      assert.equal(countMatches(html, /data-video-key="serial-location-ms391-ms311"/g), 0, `${route} must not show the serial video`);
      assert.equal(countMatches(html, /data-video-key="chain-selection-stihl"/g), 1, `${route} must show the chain video trigger once`);
      assert.ok(html.includes(`data-video-placement="${expected.placement}"`), `${route} chain placement mismatch`);
      assert.ok(html.includes(expected.label), `${route} missing chain trigger label`);
      assert.ok(html.includes('data-video-aspect="16:9"'), `${route} chain trigger must be 16:9`);
      assert.ok(html.includes('data-video-followup-href='), `${route} missing follow-up href`);
      assert.ok(!html.includes('<iframe'), `${route} must not render an iframe on load`);
      if (expected.startKey) {
        assert.equal(countMatches(html, new RegExp(`data-video-key="${expected.startKey}"`, 'g')), 1, `${route} must show the contextual start video once`);
        assert.equal(countMatches(html, /data-video-key="start-causes-stihl"/g) + countMatches(html, /data-video-key="cold-warm-start-stihl"/g), 1, `${route} must not stack both start videos`);
        assert.ok(html.includes(`data-video-placement="${expected.startPlacement}"`), `${route} start video placement mismatch`);
        assert.ok(html.includes(expected.startLabel), `${route} missing start trigger label`);
      }
      if (expected.de) {
        assert.ok(html.includes('niederländische Bildschirmtexte'), `${route} missing DE screen-text notice`);
        assert.ok(html.includes('Finde die passende Sägekette für deine STIHL-Maschine.'), `${route} missing DE follow-up copy`);
      } else {
        assert.ok(html.includes('Vind de juiste zaagketting voor jouw STIHL-machine.'), `${route} missing NL follow-up copy`);
      }
      const videos = extractVideoObjects(html);
      assert.equal(videos.length, expected.videos, `${route} VideoObject count mismatch`);
      const chainVideoObject = videos.find((video) => video.name === chainName);
      assert.ok(chainVideoObject, `${route} missing chain VideoObject`);
      assert.equal(chainVideoObject.uploadDate, '2026-12-24T00:18:02Z');
      assert.equal(chainVideoObject.embedUrl, 'https://www.youtube-nocookie.com/embed/2sI8UYaj0Bk');
    }

    for (const route of ['/onderdelen/', '/bosmaaiers/fs-38/']) {
      const response = await httpRequest(baseUrl, route);
      assert.equal(response.status, 200, `${route} must return 200`);
      assert.equal(countMatches(response.text, /data-instruction-video-open="true"/g), 0, `${route} must not show any instruction video`);
      assert.equal(extractVideoObjects(response.text).length, 0, `${route} must not expose VideoObject`);
    }

    const bougieHtmlResponse = await httpRequest(baseUrl, '/onderdelen/?q=bougie');
    assert.equal(bougieHtmlResponse.status, 200);
    assert.equal(countMatches(bougieHtmlResponse.text, /data-instruction-video-open="true"/g), 1, 'Start-related parts search shows the start causes video');
    assert.equal(countMatches(bougieHtmlResponse.text, /data-video-key="start-causes-stihl"/g), 1);
    assert.equal(countMatches(bougieHtmlResponse.text, /data-video-key="chain-selection-stihl"/g), 0, 'Start context suppresses the chain video');
    assert.ok(bougieHtmlResponse.text.includes('data-video-placement="parts_start_finder"'));
    assert.ok(bougieHtmlResponse.text.includes('Video: 6 oorzaken bij startproblemen'));
    assert.equal(extractVideoObjects(bougieHtmlResponse.text).length, 1);
    assert.ok(!bougieHtmlResponse.text.includes('<iframe'));

    const partsChainHtml = (await httpRequest(baseUrl, '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen')).text;
    assert.ok(partsChainHtml.includes('data-instruction-video-section="parts_chain_finder"'));
    assert.ok(partsChainHtml.includes('data-video-followup-href="/onderdelen/?q=zaagketting&amp;category=zaaguitrusting&amp;machine_type=kettingzagen#parts-results"'));
    assert.ok(partsChainHtml.includes('Vind de juiste zaagketting voor jouw STIHL-machine.'));
    assert.ok(partsChainHtml.includes('niet universeel passend'));
    assert.ok(partsChainHtml.includes('after_video: videoContext ? true : undefined'), 'Parts search affiliate clicks must carry after-video context');
    const modelPartsSource = fs.readFileSync(path.join(rootDir, 'src/components/ModelPartsPageTemplate.js'), 'utf8');
    assert.ok(modelPartsSource.includes('after_video: videoContext ? true : undefined'), 'Model parts affiliate clicks must carry after-video context');
    assert.ok(modelPartsSource.includes('...(videoContext ? videoContext : {})'));
    const genericPartsHtml = (await httpRequest(baseUrl, '/onderdelen/')).text;
    assert.ok(genericPartsHtml.includes('Zaagkettingen & Zaagbladen'));
    assert.ok(genericPartsHtml.includes('category=zaaguitrusting'));
    assert.ok(!genericPartsHtml.includes('data-instruction-video-open="true"'));

    const moduleResponse = await httpRequest(baseUrl, '/src/components/InstructionVideo.js');
    assert.equal(moduleResponse.status, 200);
    assert.ok(String(moduleResponse.headers['content-type']).includes('javascript'));
    assert.ok(moduleResponse.text.includes('export function renderInstructionVideoTriggerHtml'));

    const thumbnailResponse = await httpRequest(baseUrl, '/src/assets/instruction-video-serial-ms391-ms311.jpg');
    assert.equal(thumbnailResponse.status, 200);
    assert.ok(String(thumbnailResponse.headers['content-type']).includes('image/jpeg'));

    const chainThumbnailResponse = await httpRequest(baseUrl, '/src/assets/instruction-video-chain-2sI8UYaj0Bk.jpg');
    assert.equal(chainThumbnailResponse.status, 200);
    assert.ok(String(chainThumbnailResponse.headers['content-type']).includes('image/jpeg'));

    for (const thumbnail of ['instruction-video-start-6-causes-x_5tzX4gI0g.jpg', 'instruction-video-cold-warm-start-izA9L2ynIGw.jpg']) {
      const response = await httpRequest(baseUrl, `/src/assets/${thumbnail}`);
      assert.equal(response.status, 200, `${thumbnail} must be served`);
      assert.ok(String(response.headers['content-type']).includes('image/jpeg'));
    }

    const cssResponse = await httpRequest(baseUrl, '/css/instruction-video.css');
    assert.equal(cssResponse.status, 200);
    assert.ok(String(cssResponse.headers['content-type']).includes('text/css'));
    assert.ok(cssResponse.text.includes('.stihl-video-modal'));
    assert.ok(cssResponse.text.includes('aspect-ratio: 9 / 16'));
    assert.ok(cssResponse.text.includes('aspect-ratio: 16 / 9'));
    assert.ok(cssResponse.text.includes('.stihl-video-card--landscape'));
    assert.ok(cssResponse.text.includes('.stihl-video-dialog--landscape'));

    const newEvents = ['instruction_video_open', 'instruction_video_start', 'instruction_video_followup_click', 'serial_search_after_video', 'part_search_after_video'];
    for (const eventType of newEvents) {
      const denied = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ event_type: eventType, video_id: 'vzwNEZ-K9QE' })
      });
      assert.equal(denied.status, 202);
      assert.equal(JSON.parse(denied.text).recorded, false, 'Without consent no telemetry may be recorded');

      const accepted = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: 'stihl_cookie_consent=granted'
        },
        body: JSON.stringify({
          event_type: eventType,
          video_id: 'vzwNEZ-K9QE',
          video_key: 'serial-location-ms391-ms311',
          video_placement: 'home_serial_search',
          after_video: true,
          serial_number: '184592301',
          serial: '184592301',
          query: '184592301'
        })
      });
      assert.equal(accepted.status, 202, `${eventType} must be accepted`);
      assert.equal(JSON.parse(accepted.text).recorded, true, `${eventType} must be recorded with consent`);
    }

    const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
    assert.ok(serverSource.includes('EVENT_TYPES.INSTRUCTION_VIDEO_OPEN'));
    assert.ok(serverSource.includes('EVENT_TYPES.INSTRUCTION_VIDEO_START'));
    assert.ok(serverSource.includes('EVENT_TYPES.INSTRUCTION_VIDEO_FOLLOWUP_CLICK'));
    assert.ok(serverSource.includes('EVENT_TYPES.SERIAL_SEARCH_AFTER_VIDEO'));
    assert.ok(serverSource.includes('EVENT_TYPES.PART_SEARCH_AFTER_VIDEO'));
    assert.ok(serverSource.includes('instruction-video-chain-2sI8UYaj0Bk.jpg'));
    assert.ok(serverSource.includes('video_id: cleanVideoId'));
    assert.ok(serverSource.includes('video_placement: cleanVideoPlacement'));
    assert.ok(serverSource.includes('after_video: afterVideo'));
    assert.ok(!serverSource.includes('model: bodyObj.serialNumber'), 'Serial number must never be logged as model');
    assert.ok(!serverSource.includes('{ input: code'), 'Submitted code must never be logged as analytics input');

    const analyticsSource = fs.readFileSync(path.join(rootDir, 'src/components/SiteAnalytics.js'), 'utf8');
    assert.ok(analyticsSource.includes('instruction_video_open: true'));
    assert.ok(analyticsSource.includes('instruction_video_start: true'));
    assert.ok(analyticsSource.includes('instruction_video_followup_click: true'));
    assert.ok(analyticsSource.includes('serial_search_after_video: true'));
    assert.ok(analyticsSource.includes('part_search_after_video: true'));
    assert.ok(analyticsSource.includes('activeInstructionVideoContext'));
    assert.ok(analyticsSource.includes("after_video: videoContext && videoContext.after_video === true ? true : undefined"))
    assert.ok(analyticsSource.includes('landingVideoContext'), 'YouTube UTM landing context must feed affiliate click attribution');

    const intentSource = fs.readFileSync(path.join(rootDir, 'src/components/IntentPageTemplate.js'), 'utf8');
    assert.ok(intentSource.includes('data-machinegarage-chain-video="true"'));
    assert.ok(intentSource.includes('machinegarage_chain'));
    assert.ok(intentSource.includes('renderMachinegarageChainVideo'));
    assert.ok(intentSource.includes('buildGarageChainFollowUpHref'));
    assert.ok(intentSource.includes('?variant='));

    const passportSource = fs.readFileSync(path.join(rootDir, 'src/components/IntentPageTemplate.js'), 'utf8');
    assert.ok(passportSource.includes("action_context: 'passport_hub', section_context: 'machinegarage', ...videoContext"));
    assert.ok(passportSource.includes("serial_present: Boolean(serial), model_slug: modelSlug, action_context: 'passport_hub', section_context: 'machinegarage', ...videoContext"));
    assert.ok(passportSource.includes("action_context: 'purchase_proof_pilot', ...videoContext"));
    assert.ok(passportSource.includes("window.trackStihlEvent('passport_saved', { placement: 'model_only', ...videoContext })"));

    const indexSource = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    assert.ok(indexSource.includes("window.stihlInstructionVideo?.notifySerialSearch?.()"), 'Homepage serial search must notify after-video lookup');
    assert.ok(indexSource.includes('<div data-instruction-video-mount="serial-location-ms391-ms311"'), 'Homepage must keep the central mount placeholder');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
