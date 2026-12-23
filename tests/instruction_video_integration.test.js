import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  INSTRUCTION_VIDEOS,
  INSTRUCTION_VIDEO_SCRIPT_ATTR,
  appendInstructionVideoJsonLd,
  canLoadEmbed,
  deriveAfterVideoContext,
  findInstructionVideos,
  findInstructionVideosForModel,
  getInstructionVideo,
  getInstructionVideoCopy,
  getInstructionVideoForModel,
  injectInstructionVideoIntoHtml,
  matchesInstructionVideo,
  normalizeInstructionVideoLocale,
  renderInstructionVideoJsonLd,
  renderInstructionVideoTriggerHtml,
  sanitizeInstructionVideoAnalyticsParams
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
  assert.equal(video.uploadDate, '2026-12-21');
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
});

test('InstructionVideo structured data: VideoObject with verified metadata only', () => {
  const data = renderInstructionVideoJsonLd({ locale: 'nl-NL' });
  assert.equal(data['@context'], 'https://schema.org');
  assert.equal(data['@type'], 'VideoObject');
  assert.equal(data.name, 'STIHLDecoder Serienummer MS391 MS311');
  assert.deepEqual(data.thumbnailUrl, ['https://i.ytimg.com/vi/vzwNEZ-K9QE/oar2.jpg']);
  assert.equal(data.uploadDate, '2026-12-21');
  assert.equal(data.embedUrl, 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE');
  assert.equal(data.inLanguage, 'nl-NL');
  assert.equal(data.duration, undefined, 'No unverified duration in structured data');
  assert.deepEqual(data.about.map((entry) => entry.name), ['STIHL MS 391', 'STIHL MS 311']);

  const deData = renderInstructionVideoJsonLd({ locale: 'de-DE' });
  assert.match(deData.description, /niederländische Bildschirmtexte/);
  assert.equal(deData.uploadDate, '2026-12-21');

  const graph = { '@context': 'https://schema.org', '@graph': [] };
  appendInstructionVideoJsonLd(graph, { locale: 'nl-NL' });
  appendInstructionVideoJsonLd(graph, { locale: 'nl-NL' });
  assert.equal(graph['@graph'].length, 1, 'Appending twice must not duplicate the VideoObject');
});

test('InstructionVideo analytics: allowlist strips serial numbers and supports after-video context', () => {
  assert.equal(EVENT_TYPES.INSTRUCTION_VIDEO_OPEN, 'instruction_video_open');
  assert.equal(EVENT_TYPES.INSTRUCTION_VIDEO_START, 'instruction_video_start');
  assert.equal(EVENT_TYPES.SERIAL_SEARCH_AFTER_VIDEO, 'serial_search_after_video');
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
  assert.ok(injected.includes('2026-12-21'));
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
    assert.equal(countMatches(nl, /data-instruction-video-open="true"/g), 1, `NL ${slug} must show the video once`);
    assert.ok(nl.includes('data-video-placement="model_page"'));
    assert.ok(nl.includes('Voor andere modellen kan de locatie verschillen.'));
    assert.equal(extractVideoObjects(nl).length, 1);
    assert.ok(!nl.includes('<iframe'));

    const de = renderGermanModelPage(model, database);
    assert.equal(countMatches(de, /data-instruction-video-open="true"/g), 1, `DE ${slug} must show the video once`);
    assert.ok(de.includes('Wo finde ich meine Seriennummer?'));
    assert.ok(de.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
    assert.ok(!de.includes('/stihl-paspoort/'), 'DE model page must not contain NL passport links');
    assert.equal(extractVideoObjects(de).length, 1);
    assert.ok(!de.includes('<iframe'));
  }

  const nlOther = renderModelPageHtml(modelFor('ms-260'), database);
  assert.equal(countMatches(nlOther, /data-instruction-video-open="true"/g), 0, 'MS 260 must not show the MS 391/MS 311 video');
  assert.equal(extractVideoObjects(nlOther).length, 0);

  const deOther = renderGermanModelPage(modelFor('ms-260'), database);
  assert.equal(countMatches(deOther, /data-instruction-video-open="true"/g), 0, 'DE MS 260 must not show the video');
  assert.equal(extractVideoObjects(deOther).length, 0);

  const deDecoder = renderGermanDecoderPage(database);
  assert.equal(countMatches(deDecoder, /data-instruction-video-open="true"/g), 1);
  assert.ok(deDecoder.includes('data-video-placement="de_serial_search"'));
  assert.ok(deDecoder.includes('niederländische Bildschirmtexte'));
  assert.equal(extractVideoObjects(deDecoder).length, 1);

  const dePassport = renderGermanPassportPage(database);
  assert.equal(countMatches(dePassport, /data-instruction-video-open="true"/g), 1);
  assert.ok(dePassport.includes('data-video-placement="passport_add_machine"'));
  assert.ok(dePassport.includes('niederländische Bildschirmtexte'));
  assert.equal(extractVideoObjects(dePassport).length, 1);
  assert.ok(!dePassport.includes('/stihl-paspoort/#maak='));

  const { server } = await import('../server.js');
  const addr = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const pageExpectations = [
      ['/', { placement: 'home_serial_search', label: 'Waar vind ik mijn serienummer?' }],
      ['/de/seriennummer/', { placement: 'de_serial_search', label: 'Wo finde ich meine Seriennummer?', de: true }],
      ['/stihl-paspoort/', { placement: 'passport_add_machine', label: 'Waar vind ik mijn serienummer?' }],
      ['/de/maschinenpass/', { placement: 'passport_add_machine', label: 'Wo finde ich meine Seriennummer?', de: true }],
      ['/de/meine-maschinen/', { placement: 'passport_add_machine', label: 'Wo finde ich meine Seriennummer?', de: true }],
      ['/kettingzagen/ms-391/', { placement: 'model_page', label: 'Waar vind ik mijn serienummer?' }],
      ['/kettingzagen/ms-311/', { placement: 'model_page', label: 'Waar vind ik mijn serienummer?' }],
      ['/de/kettingzagen/ms-391/', { placement: 'model_page', label: 'Wo finde ich meine Seriennummer?', de: true }],
      ['/de/kettingzagen/ms-311/', { placement: 'model_page', label: 'Wo finde ich meine Seriennummer?', de: true }],
      ['/gidsen/serienummer-locaties/', { placement: 'serial_location_guide', label: 'Waar vind ik mijn serienummer?' }]
    ];

    for (const [route, expected] of pageExpectations) {
      const response = await httpRequest(baseUrl, route);
      assert.equal(response.status, 200, `${route} must return 200`);
      const html = response.text;
      assert.equal(countMatches(html, /data-instruction-video-open="true"/g), 1, `${route} must contain exactly one video trigger`);
      assert.ok(html.includes(`data-video-placement="${expected.placement}"`), `${route} placement mismatch`);
      assert.ok(html.includes(expected.label), `${route} missing visible trigger label`);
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
      assert.equal(videoObjects.length, 1, `${route} must include exactly one VideoObject`);
      assert.equal(videoObjects[0].name, 'STIHLDecoder Serienummer MS391 MS311');
      assert.equal(videoObjects[0].uploadDate, '2026-12-21');
      assert.equal(videoObjects[0].embedUrl, 'https://www.youtube-nocookie.com/embed/vzwNEZ-K9QE');
      assert.equal(videoObjects[0].inLanguage, 'nl-NL');
      assert.ok(!JSON.stringify(videoObjects[0]).includes('"duration"'));
    }

    for (const route of ['/kettingzagen/ms-260/', '/de/kettingzagen/ms-260/']) {
      const response = await httpRequest(baseUrl, route);
      assert.equal(response.status, 200, `${route} must return 200`);
      assert.equal(countMatches(response.text, /data-instruction-video-open="true"/g), 0, `${route} must not show the video`);
      assert.equal(extractVideoObjects(response.text).length, 0, `${route} must not expose VideoObject`);
    }

    const moduleResponse = await httpRequest(baseUrl, '/src/components/InstructionVideo.js');
    assert.equal(moduleResponse.status, 200);
    assert.ok(String(moduleResponse.headers['content-type']).includes('javascript'));
    assert.ok(moduleResponse.text.includes('export function renderInstructionVideoTriggerHtml'));

    const thumbnailResponse = await httpRequest(baseUrl, '/src/assets/instruction-video-serial-ms391-ms311.jpg');
    assert.equal(thumbnailResponse.status, 200);
    assert.ok(String(thumbnailResponse.headers['content-type']).includes('image/jpeg'));

    const cssResponse = await httpRequest(baseUrl, '/css/instruction-video.css');
    assert.equal(cssResponse.status, 200);
    assert.ok(String(cssResponse.headers['content-type']).includes('text/css'));
    assert.ok(cssResponse.text.includes('.stihl-video-modal'));
    assert.ok(cssResponse.text.includes('aspect-ratio: 9 / 16'));

    const newEvents = ['instruction_video_open', 'instruction_video_start', 'serial_search_after_video'];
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
    assert.ok(serverSource.includes('EVENT_TYPES.SERIAL_SEARCH_AFTER_VIDEO'));
    assert.ok(serverSource.includes('video_id: cleanVideoId'));
    assert.ok(serverSource.includes('video_placement: cleanVideoPlacement'));
    assert.ok(serverSource.includes('after_video: afterVideo'));
    assert.ok(!serverSource.includes('model: bodyObj.serialNumber'), 'Serial number must never be logged as model');
    assert.ok(!serverSource.includes('{ input: code'), 'Submitted code must never be logged as analytics input');

    const analyticsSource = fs.readFileSync(path.join(rootDir, 'src/components/SiteAnalytics.js'), 'utf8');
    assert.ok(analyticsSource.includes('instruction_video_open: true'));
    assert.ok(analyticsSource.includes('instruction_video_start: true'));
    assert.ok(analyticsSource.includes('serial_search_after_video: true'));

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
