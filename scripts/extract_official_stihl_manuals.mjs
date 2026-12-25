/**
 * Fase HANDLEIDINGEN-1: download and extract preferred-language official STIHL
 * manuals for all canonical models linked in the manual registry.
 *
 * Usage:
 *   node scripts/extract_official_stihl_manuals.mjs --shard 0/4
 *   node scripts/extract_official_stihl_manuals.mjs --doc STIHL-L000011662 --force
 *
 * Raw PDFs and per-document extraction results live under /tmp and are not
 * committed. scripts/compile_official_manual_enrichment.mjs merges the results.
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
const PDF_CACHE_DIR = process.env.MANUAL_PDF_CACHE_DIR || '/tmp/official_manuals_pdf_cache';
const EXTRACTION_DIR = process.env.MANUAL_EXTRACTION_DIR || '/tmp/official_manual_extractions';
const TIMEOUT_MS = Number(process.env.MANUAL_PDF_TIMEOUT_MS || 120000);

function parseArgs(argv) {
  const args = { shard: null, doc: null, force: false, limit: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--shard') args.shard = argv[++i];
    else if (arg === '--doc') args.doc = argv[++i];
    else if (arg === '--limit') args.limit = Number(argv[++i] || 0);
    else if (arg === '--force') args.force = true;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
fs.mkdirSync(PDF_CACHE_DIR, { recursive: true });
fs.mkdirSync(EXTRACTION_DIR, { recursive: true });

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
const knownModels = (db.models || []).map((model) => model.model_name).filter(Boolean);
const modelBySlug = new Map((db.models || []).map((model) => [model.slug, model]));

const LANGUAGE_PRIORITY = ['nl', 'de', 'en'];
function pickPreferredLink(links) {
  if (!Array.isArray(links) || links.length === 0) return null;
  for (const language of LANGUAGE_PRIORITY) {
    const found = links.find((link) => link.language === language);
    if (found) return found;
  }
  return links[0];
}

const docPlan = new Map();
for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  const link = pickPreferredLink(page.links);
  if (!link) continue;
  if (!docPlan.has(link.document_id)) {
    const doc = registry.documents[link.document_id] || {};
    docPlan.set(link.document_id, {
      document_id: link.document_id,
      url: link.url,
      title: doc.title || link.title,
      language: doc.language || link.language,
      date: doc.date || link.date || null,
      models: []
    });
  }
  const model = modelBySlug.get(slug);
  docPlan.get(link.document_id).models.push({
    slug,
    model_name: page.canonical_model_name || model?.model_name || slug,
    category_slug: page.category_slug || model?.category_slug || ''
  });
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
          'User-Agent': 'STIHLDecoder-ManualExtraction/1.0 (+https://www.stihldecoder.nl)',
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
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('Download mislukt');
}

let entries = [...docPlan.values()].sort((a, b) => a.document_id.localeCompare(b.document_id));
if (args.doc) entries = entries.filter((entry) => entry.document_id === args.doc);
if (args.shard) {
  const [shardRaw, totalRaw] = args.shard.split('/').map(Number);
  if (!Number.isFinite(shardRaw) || !Number.isFinite(totalRaw) || totalRaw < 1 || shardRaw < 0 || shardRaw >= totalRaw) {
    throw new Error(`Ongeldige --shard waarde: ${args.shard}`);
  }
  entries = entries.filter((_, index) => index % totalRaw === shardRaw);
}
if (args.limit > 0) entries = entries.slice(0, args.limit);

console.log(`Extractie: ${entries.length} documenten (shard ${args.shard || 'alle'}), ${[...docPlan.values()].reduce((acc, d) => acc + d.models.length, 0)} modellen totaal`);
let processed = 0;
for (const entry of entries) {
  const outPath = path.join(EXTRACTION_DIR, `${entry.document_id}.json`);
  if (!args.force && fs.existsSync(outPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (existing.document_id === entry.document_id) {
        processed += 1;
        if (processed % 5 === 0) console.log(`[${args.shard || 'all'}] ${processed}/${entries.length} (cache) ${entry.document_id}`);
        continue;
      }
    } catch { /* re-extract */ }
  }
  const startedAt = Date.now();
  const pdfPath = path.join(PDF_CACHE_DIR, `${entry.document_id}.pdf`);
  const result = {
    document_id: entry.document_id,
    url: entry.url,
    title: entry.title,
    language: entry.language,
    date: entry.date,
    document_revision: null,
    pages: 0,
    downloaded_at: new Date().toISOString(),
    models: [],
    error: null
  };
  try {
    const download = await downloadPdf(entry.url, pdfPath);
    const pdfPages = await readPdfPages(pdfPath);
    result.pages = pdfPages.length;
    result.download_bytes = download.bytes;
    result.document_revision = extractRevision(pdfPages);
    for (const model of entry.models) {
      try {
        const extraction = await extractOfficialManualData({
          pdfPath,
          modelName: model.model_name,
          categorySlug: model.category_slug,
          language: entry.language,
          pages: pdfPages,
          knownModels
        });
        result.models.push({ ...model, extraction });
      } catch (error) {
        result.models.push({ ...model, extraction: null, model_error: String(error?.message || error) });
      }
    }
  } catch (error) {
    result.error = String(error?.message || error);
  }
  fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  processed += 1;
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`[${args.shard || 'all'}] ${processed}/${entries.length} ${entry.document_id} lang=${entry.language} pages=${result.pages} models=${result.models.length} ${result.error ? `FOUT=${result.error}` : ''} (${seconds}s)`);
}
console.log(`Klaar: ${processed}/${entries.length} documenten verwerkt.`);
