/**
 * Fase HANDLEIDINGEN-2: download and read every official STIHL PDF that supports
 * a published canonical model page (including the safe links added in this
 * phase), once per unique document. A shared PDF is extracted for every linked
 * model, with all language sections read. Raw PDFs are caching artifacts and
 * are not committed; per-document results live in MANUAL_EXTRACTION_DIR_V2.
 *
 * Usage:
 *   node scripts/extract_official_stihl_manuals_v2.mjs
 *   node scripts/extract_official_stihl_manuals_v2.mjs --doc STIHL-L000011662 --force
 *   node scripts/extract_official_stihl_manuals_v2.mjs --docs "ID1,ID2" --force
 *   node scripts/extract_official_stihl_manuals_v2.mjs --budget 270
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { extractOfficialManualData, readPdfPages } from './lib/officialManualPdfExtractor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const REGISTRY_PATH = path.join(ROOT, 'data/official_manuals_registry.json');
const DB_PATH = path.join(ROOT, 'data/stihl_database.json');
const PDF_CACHE_DIR = process.env.MANUAL_PDF_CACHE_DIR_V2 || '/tmp/official_manuals_pdf_cache_v2';
const EXTRACTION_DIR = process.env.MANUAL_EXTRACTION_DIR_V2 || '/tmp/official_manual_extractions_v2';
const TIMEOUT_MS = Number(process.env.MANUAL_PDF_TIMEOUT_MS || 90000);
const EXTRACTION_VERSION = 'handide2-v3';

function parseArgs(argv) {
  const args = { doc: null, docs: null, force: false, budget: Number(process.env.EXTRACT_BUDGET_SECONDS || 270), concurrency: Number(process.env.EXTRACT_CONCURRENCY || 5), keepPdf: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--doc') args.doc = argv[++i];
    else if (arg === '--docs') args.docs = String(argv[++i] || '').split(',').map((v) => v.trim()).filter(Boolean);
    else if (arg === '--force') args.force = true;
    else if (arg === '--budget') args.budget = Number(argv[++i] || 270);
    else if (arg === '--concurrency') args.concurrency = Number(argv[++i] || 5);
    else if (arg === '--keep-pdf') args.keepPdf = true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
fs.mkdirSync(PDF_CACHE_DIR, { recursive: true });
fs.mkdirSync(EXTRACTION_DIR, { recursive: true });

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));

const knownModelSet = new Set();
for (const model of db.models || []) if (model.model_name) knownModelSet.add(model.model_name);
for (const page of Object.values(registry.model_pages || {})) if (page.canonical_model_name) knownModelSet.add(page.canonical_model_name);
for (const machine of Object.values(registry.machines || {})) if (machine.model_name) knownModelSet.add(machine.model_name);
const knownModels = [...knownModelSet];

// Document plan: one entry per unique official PDF, with every linked model.
const docPlan = new Map();
for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  for (const link of page.links || []) {
    if (!link?.document_id || !link?.url) continue;
    if (!docPlan.has(link.document_id)) {
      const doc = registry.documents?.[link.document_id] || {};
      docPlan.set(link.document_id, {
        document_id: link.document_id,
        url: link.url,
        title: doc.title || link.title,
        language: doc.language || link.language || 'nl',
        date: doc.date || link.date || null,
        source_model_names: new Set(),
        models: []
      });
    }
    const entry = docPlan.get(link.document_id);
    if (!entry.models.some((model) => model.slug === slug)) {
      entry.models.push({
        slug,
        model_name: page.canonical_model_name || slug,
        category_slug: page.category_slug || ''
      });
    }
    entry.source_model_names.add(link.source_model_name || page.canonical_model_name || slug);
  }
}

function extractRevision(pages) {
  const counts = new Map();
  for (const page of pages.slice(0, Math.min(pages.length, 25))) {
    for (const match of page.text.matchAll(/\b0458-\d{3}-\d{4}-[A-Z0-9]\b/g)) {
      counts.set(match[0], (counts.get(match[0]) || 0) + 1);
    }
  }
  if (counts.size === 0) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

async function downloadPdf(url, destPath) {
  if (fs.existsSync(destPath)) {
    const stat = fs.statSync(destPath);
    if (stat.size > 1000) {
      const head = Buffer.alloc(5);
      const fd = fs.openSync(destPath, 'r');
      fs.readSync(fd, head, 0, 5, 0);
      fs.closeSync(fd);
      if (head.toString('ascii') === '%PDF-') return { cached: true, bytes: stat.size };
      fs.unlinkSync(destPath);
    }
  }
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'STIHLDecoder-ManualExtraction/2.0 (+https://www.stihldecoder.nl)',
          Accept: 'application/pdf,*/*;q=0.8'
        },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length < 1000 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new Error(`Geen geldige PDF (${buffer.length} bytes, content-type ${res.headers.get('content-type') || 'onbekend'})`);
      }
      fs.writeFileSync(destPath, buffer);
      return { cached: false, bytes: buffer.length };
    } catch (error) {
      lastError = error?.name === 'AbortError' ? new Error('TIMEOUT') : error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('Download mislukt');
}

let entries = [...docPlan.values()].sort((a, b) => a.document_id.localeCompare(b.document_id));
if (args.doc) entries = entries.filter((entry) => entry.document_id === args.doc);
if (args.docs && args.docs.length > 0) {
  const wantedDocs = new Set(args.docs);
  entries = entries.filter((entry) => wantedDocs.has(entry.document_id));
}

const startedAt = Date.now();
const budgetMs = Math.max(20, args.budget) * 1000;
let processed = 0;
let skipped = 0;
let failed = 0;
let imageOnly = 0;
let queueIndex = 0;

async function processDoc(entry) {
  const outPath = path.join(EXTRACTION_DIR, `${entry.document_id}.json`);
  if (!args.force && fs.existsSync(outPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (existing.extraction_version === EXTRACTION_VERSION && !existing.error) {
        skipped += 1;
        return;
      }
    } catch { /* re-extract */ }
  }
  const result = {
    extraction_version: EXTRACTION_VERSION,
    document_id: entry.document_id,
    url: entry.url,
    title: entry.title,
    language: entry.language,
    date: entry.date,
    document_revision: null,
    pages: 0,
    text_pages: 0,
    image_only: false,
    extracted_at: new Date().toISOString(),
    models: [],
    error: null
  };
  const pdfPath = path.join(PDF_CACHE_DIR, `${entry.document_id}.pdf`);
  try {
    const download = await downloadPdf(entry.url, pdfPath);
    const pdfPages = await readPdfPages(pdfPath);
    result.pages = pdfPages.length;
    result.text_pages = pdfPages.filter((page) => page.text.length > 20).length;
    result.image_only = result.text_pages === 0;
    result.download_bytes = download.bytes;
    result.document_revision = extractRevision(pdfPages);
    for (const model of entry.models) {
      try {
        const extraction = await extractOfficialManualData({
          pdfPath,
          modelName: model.model_name,
          categorySlug: model.category_slug,
          language: result.language,
          pages: pdfPages,
          knownModels,
          allLanguages: true
        });
        result.models.push({ ...model, extraction });
      } catch (error) {
        result.models.push({ ...model, extraction: null, model_error: String(error?.message || error) });
      }
    }
    if (result.image_only) imageOnly += 1;
    if (!args.keepPdf) {
      try { fs.unlinkSync(pdfPath); } catch { /* ignore */ }
    }
  } catch (error) {
    result.error = String(error?.message || error);
    failed += 1;
  }
  fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  processed += 1;
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (processed <= 3 || processed % 10 === 0 || result.error) {
    console.log(`[${entry.language}] ${processed} verwerkt / ${skipped} cache / ${failed} fout | ${entry.document_id} pages=${result.pages} models=${result.models.length} imageOnly=${result.image_only}${result.error ? ` FOUT=${result.error}` : ''} (${seconds}s)`);
  }
}

async function worker() {
  while (Date.now() - startedAt < budgetMs) {
    const index = queueIndex;
    queueIndex += 1;
    if (index >= entries.length) return;
    await processDoc(entries[index]);
  }
}

await Promise.all(Array.from({ length: Math.max(1, args.concurrency) }, () => worker()));
const remaining = entries.slice(queueIndex).length;
console.log(JSON.stringify({
  documents_in_plan: entries.length,
  processed_now: processed,
  skipped_cache: skipped,
  failed_now: failed,
  image_only_downloaded: imageOnly,
  remaining,
  elapsed_seconds: Math.round((Date.now() - startedAt) / 1000)
}, null, 2));
if (remaining > 0) process.exitCode = 0;
