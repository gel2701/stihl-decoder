#!/usr/bin/env node
/**
 * Read-only validation of generated VideoObject JSON-LD on instruction-video
 * pages. Checks every public route family, including pages with multiple
 * videos, negative pages, and the shared NL/DE publication timestamps.
 *
 * Usage: node scripts/video_structured_data_production_verify.mjs --base=https://www.stihldecoder.nl
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  INSTRUCTION_VIDEOS,
  isChainsawVideoModel,
  isPetrolChainsawForStartVideo,
  validateUploadDateTime
} from '../src/components/InstructionVideo.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  return [key, rest.join('=')];
}));
const BASE = (args.get('base') || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const OUTPUT_PATH = path.resolve(ROOT_DIR, args.get('output') || 'output/video-structured-data/production_validation.json');

const VIDEO_IDS = {
  serial: 'vzwNEZ-K9QE',
  chain: '2sI8UYaj0Bk',
  startCauses: 'x_5tzX4gI0g',
  coldWarm: 'izA9L2ynIGw',
  cleaning: 'CO6mNhjLfIM',
  mowing: 'pFIZ9W1XIb4'
};
const EXPECTED_UPLOAD_DATE = Object.fromEntries(Object.values(INSTRUCTION_VIDEOS).map((video) => [video.youtubeId, video.uploadDate]));

const ROUTES = [
  { route: '/', expect: ['serial'] },
  { route: '/de/seriennummer/', expect: ['serial'] },
  { route: '/stihl-paspoort/', expect: ['serial', 'chain', 'startCauses', 'coldWarm'] },
  { route: '/de/maschinenpass/', expect: ['serial', 'chain', 'startCauses', 'coldWarm'] },
  { route: '/de/meine-maschinen/', expect: ['serial', 'chain', 'startCauses', 'coldWarm'] },
  { route: '/kettingzagen/ms-391/', expect: ['serial', 'chain', 'coldWarm'] },
  { route: '/de/kettingzagen/ms-391/', expect: ['serial', 'chain', 'coldWarm'] },
  { route: '/kettingzagen/ms-311/', expect: ['serial', 'chain', 'coldWarm'] },
  { route: '/de/kettingzagen/ms-311/', expect: ['serial', 'chain', 'coldWarm'] },
  { route: '/kettingzagen/ms-260/', expect: ['chain', 'coldWarm'] },
  { route: '/de/kettingzagen/ms-260/', expect: ['chain', 'coldWarm'] },
  { route: '/kettingzagen/ms-260/onderdelen/', expect: ['chain', 'startCauses'] },
  { route: '/de/kettingzagen/ms-260/ersatzteile/', expect: ['chain', 'startCauses'] },
  { route: '/gidsen/serienummer-locaties/', expect: ['serial'] },
  { route: '/gidsen/stihl-kettingzaag-start-niet/', expect: ['startCauses', 'coldWarm'] },
  { route: '/de/ratgeber/stihl-motorsaege-springt-nicht-an/', expect: ['startCauses', 'coldWarm'] },
  { route: '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen', expect: ['chain'] },
  { route: '/onderdelen/?q=bougie', expect: ['startCauses'] },
  { route: '/onderdelen/', expect: [] },
  { route: '/bosmaaiers/fs-38/', expect: [] }
];

function extractVideoObjects(html) {
  const found = [];
  for (const block of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    if (!block[1].includes('"VideoObject"')) continue;
    let parsed;
    try { parsed = JSON.parse(block[1]); } catch { continue; }
    const graph = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
    for (const node of graph) {
      if (node?.['@type'] === 'VideoObject') found.push(node);
    }
  }
  return found;
}

function objectErrors(videoObject, expectedVideoKey) {
  const errors = [];
  const expectedId = VIDEO_IDS[expectedVideoKey];
  if (!videoObject.name) errors.push('NAME_MISSING');
  if (!Array.isArray(videoObject.thumbnailUrl) || videoObject.thumbnailUrl.length === 0
    || videoObject.thumbnailUrl.some((url) => { try { return new URL(url).protocol !== 'https:'; } catch { return true; } })) {
    errors.push('THUMBNAIL_URL_INVALID');
  }
  const upload = validateUploadDateTime(videoObject.uploadDate);
  if (!upload.valid) errors.push(upload.code);
  if (expectedId && videoObject.uploadDate !== EXPECTED_UPLOAD_DATE[expectedId]) errors.push('UPLOAD_DATE_MISMATCH');
  let embedOk = false;
  try {
    const url = new URL(videoObject.embedUrl);
    embedOk = url.protocol === 'https:'
      && ['www.youtube-nocookie.com', 'www.youtube.com'].includes(url.hostname)
      && url.pathname === `/embed/${expectedId}`
      && url.search === '';
  } catch { embedOk = false; }
  if (!embedOk) errors.push('EMBED_URL_INVALID');
  if ('duration' in videoObject) errors.push('DURATION_MUST_BE_OMITTED');
  return errors;
}

function buildInventory() {
  const database = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'data', 'stihl_database.json'), 'utf8'));
  const models = database.models || [];
  const slugOf = (model) => model.slug || String(model.id || '').replace(/_/g, '-');
  const chainsaws = models.filter(isChainsawVideoModel);
  const petrol = chainsaws.filter(isPetrolChainsawForStartVideo);
  const battery = chainsaws.filter((model) => !isPetrolChainsawForStartVideo(model));
  return {
    video_timestamps: Object.values(INSTRUCTION_VIDEOS).map((video) => ({
      key: video.key, youtube_id: video.youtubeId, upload_date: video.uploadDate
    })),
    fixed_and_context_pages: ROUTES.map(({ route, expect }) => ({ route, expected_videos: expect })),
    model_page_families: {
      chainsaw_models_nl: { count: chainsaws.length, routes: chainsaws.map((model) => `/kettingzagen/${slugOf(model)}/`) },
      chainsaw_models_de: { count: chainsaws.length, routes: chainsaws.map((model) => `/de/kettingzagen/${slugOf(model)}/`) },
      petrol_chainsaw_models_with_cold_warm_start: { count: petrol.length },
      battery_or_electric_chainsaw_models_without_cold_warm_start: { count: battery.length },
      model_parts_pages_nl: { route_pattern: '/kettingzagen/:slug/onderdelen/', videos: 'chain + start-causes (petrol) or chain only (battery/electric)' },
      model_parts_pages_de: { route_pattern: '/de/kettingzagen/:slug/ersatzteile/', videos: 'chain + start-causes (petrol) or chain only (battery/electric)' }
    },
    not_placed_on_public_pages: Object.values(INSTRUCTION_VIDEOS)
      .filter((video) => !['vzwNEZ-K9QE', '2sI8UYaj0Bk', 'x_5tzX4gI0g', 'izA9L2ynIGw'].includes(video.youtubeId))
      .map((video) => ({ key: video.key, youtube_id: video.youtubeId }))
  };
}

async function fetchPage(route) {
  const url = `${BASE}${route}`;
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  return { url, status: response.status, text: await response.text() };
}

const output = {
  generated_at: new Date().toISOString(),
  base_url: BASE,
  inventory: buildInventory(),
  checks: [],
  passed: 0,
  failed: 0
};

for (const { route, expect } of ROUTES) {
  const result = { route, expected: expect, status: null, count: 0, passed: false, errors: [] };
  try {
    const page = await fetchPage(route);
    result.status = page.status;
    if (page.status !== 200) result.errors.push(`HTTP_${page.status}`);
    const videoObjects = extractVideoObjects(page.text);
    result.count = videoObjects.length;
    if (videoObjects.length !== expect.length) result.errors.push(`COUNT_${videoObjects.length}_EXPECTED_${expect.length}`);
    const expectedIds = new Set(expect.map((key) => VIDEO_IDS[key]));
    const actualIds = new Set();
    for (const object of videoObjects) {
      const url = (() => { try { return new URL(object.embedUrl).pathname.split('/').pop(); } catch { return null; } })();
      const key = expect.find((candidate) => VIDEO_IDS[candidate] === url);
      if (!key) {
        result.errors.push(`UNEXPECTED_VIDEO_${url}`);
        continue;
      }
      actualIds.add(url);
      const errors = objectErrors(object, key);
      if (errors.length) result.errors.push(`${key}:${errors.join('+')}`);
    }
    for (const id of expectedIds) {
      if (!actualIds.has(id)) result.errors.push(`MISSING_${id}`);
    }
    if (expect.length === 0 && /data-instruction-video-open="true"/.test(page.text)) result.errors.push('UNEXPECTED_VIDEO_TRIGGER');
    result.passed = result.errors.length === 0;
  } catch (error) {
    result.errors.push(`FETCH_ERROR:${error.message}`);
  }
  if (result.passed) output.passed += 1; else output.failed += 1;
  output.checks.push(result);
}

fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
console.log(`video structured data: ${output.passed}/${output.checks.length} checks passed, ${output.failed} failed -> ${OUTPUT_PATH}`);
for (const check of output.checks.filter((entry) => !entry.passed)) {
  console.log(`FAIL ${check.route}: ${check.errors.join('; ')}`);
}
process.exitCode = output.failed === 0 ? 0 : 1;
