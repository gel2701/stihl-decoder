#!/usr/bin/env node
/**
 * Read-only video commerce snapshot/export script.
 *
 * Reuses the existing affiliate engine and stores. It never edits offer
 * registers, never activates products and never publishes to YouTube. The
 * existing scheduled process may call it; it is not a new background runner.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  annotateWorkqueueReferences,
  buildVideoCommerceDashboard,
  defaultVideoCommerceSnapshotPath
} from '../src/video/VideoCommerceDashboard.js';
import { buildVideoCommerceCsv } from '../src/components/VideoCommerceDashboardTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');

const args = process.argv.slice(2);
const writeSnapshot = args.includes('--write-snapshot');
const jsonOutIndex = args.indexOf('--json-out');
const csvOutIndex = args.indexOf('--csv-out');
const jsonOut = jsonOutIndex >= 0 ? args[jsonOutIndex + 1] : null;
const csvOut = csvOutIndex >= 0 ? args[csvOutIndex + 1] : null;

const dashboard = await buildVideoCommerceDashboard();
dashboard.videos = dashboard.videos.map((video) => ({
  ...video,
  resolved: {
    ...video.resolved,
    ...annotateWorkqueueReferences([video.resolved])[0]
  }
}));

if (writeSnapshot) {
  const snapshotPath = defaultVideoCommerceSnapshotPath();
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
  fs.writeFileSync(snapshotPath, `${JSON.stringify(dashboard.snapshot, null, 2)}\n`);
  console.log(`Snapshot geschreven: ${snapshotPath}`);
}

if (jsonOut) {
  const target = path.resolve(rootDir, jsonOut);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({
    generatedAt: dashboard.generatedAt,
    summary: dashboard.summary,
    totals: dashboard.totals,
    videos: dashboard.videos.map((video) => ({
      video_key: video.video_key,
      youtube_id: video.youtube_id,
      registered: video.video.registered,
      topic: video.video.topic,
      maintenance_action: video.video.maintenance_action,
      products: video.products,
      missing_offers: video.missing_offers,
      descriptions: video.descriptions,
      monitor: video.monitor,
      analytics: video.analytics
    }))
  }, null, 2)}\n`);
  console.log(`JSON-export geschreven: ${target}`);
}

if (csvOut) {
  const target = path.resolve(rootDir, csvOut);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buildVideoCommerceCsv(dashboard));
  console.log(`CSV-export geschreven: ${target}`);
}

console.log(JSON.stringify({
  summary: dashboard.summary,
  totals: dashboard.totals,
  videos: dashboard.videos.map((video) => ({
    video_key: video.video_key,
    youtube_id: video.youtube_id,
    registered: video.video.registered,
    products: video.products.length,
    active_offers: ['NL', 'DE'].reduce((sum, market) => sum + video.products.reduce((inner, product) =>
      inner + (product.markets?.[market]?.active_offers?.length || 0), 0), 0),
    missing: video.missing_offers.length,
    warnings: (video.monitor?.warnings?.length || 0) + (video.monitor?.description_warnings?.length || 0)
  }))
}, null, 2));
