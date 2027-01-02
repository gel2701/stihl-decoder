#!/usr/bin/env node
/**
 * UX-3B — OCR helper for callout numbers on raster STIHL IPL illustrations.
 * Reads one local image, prints JSON with digit words and percentage positions.
 * Uses the project's existing tesseract.js dependency. For a local run outside
 * node_modules, set UX3B_TESSERACT_MODULE and UX3B_TESSERACT_LANG_PATH.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , imagePath, widthArg, heightArg] = process.argv;
if (!imagePath) {
  console.error('usage: node scripts/ux3b_ocr_callouts.mjs <image> <width> <height>');
  process.exit(2);
}
const width = Number(widthArg);
const height = Number(heightArg);
const moduleSpec = process.env.UX3B_TESSERACT_MODULE || 'tesseract.js';
const importTarget = /^(file:|https?:)/.test(moduleSpec)
  ? moduleSpec
  : path.isAbsolute(moduleSpec)
    ? pathToFileURL(moduleSpec).href
    : moduleSpec;
const { createWorker } = await import(importTarget);
const langPath = process.env.UX3B_TESSERACT_LANG_PATH
  || path.join(process.cwd(), 'node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int');
const cachePath = process.env.UX3B_TESSERACT_CACHE || path.join(process.env.TEMP || '/tmp', 'ux3b_ocr_cache');
const worker = await createWorker('eng', 1, { langPath, cachePath, gzip: true });
await worker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '11' });
const { data } = await worker.recognize(imagePath);
const words = (data.words || []).map((w) => {
  const text = String(w.text || '').trim();
  const x0 = Number(w.bbox?.x0);
  const y0 = Number(w.bbox?.y0);
  const x1 = Number(w.bbox?.x1);
  const y1 = Number(w.bbox?.y1);
  return {
    text,
    confidence: Number(w.confidence) || 0,
    x_pct: width > 0 ? Number((((x0 + x1) / 2) / width * 100).toFixed(2)) : null,
    y_pct: height > 0 ? Number((((y0 + y1) / 2) / height * 100).toFixed(2)) : null
  };
}).filter((w) => /^\d{1,3}$/.test(w.text) && w.confidence >= 55 && w.x_pct != null && w.y_pct != null);
await worker.terminate();
process.stdout.write(JSON.stringify({ words }));
