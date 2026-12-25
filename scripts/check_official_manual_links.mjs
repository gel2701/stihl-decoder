/**
 * Fase HANDLEIDINGEN-1: validate every official STIHL PDF URL from the manual
 * registry. Uses parallel HEAD requests and a one-byte GET fallback. Results
 * are cached in data/official_manual_link_checks.json and can be resumed.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const REGISTRY_PATH = path.join(ROOT, 'data/official_manuals_registry.json');
const OUT_PATH = path.join(ROOT, 'data/official_manual_link_checks.json');
const CONCURRENCY = Number(process.env.MANUAL_LINK_CONCURRENCY || 24);
const TIMEOUT_MS = Number(process.env.MANUAL_LINK_TIMEOUT_MS || 20000);

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
let cache = { checked_at: null, checks: {} };
if (fs.existsSync(OUT_PATH)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
    cache = parsed.checks ? parsed : { checked_at: parsed.checked_at || null, checks: parsed };
  } catch { /* start fresh */ }
}

function save() {
  cache.checked_at = new Date().toISOString();
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(cache, null, 2)}\n`);
}

async function probe(url) {
  const checkedAt = new Date().toISOString();
  const headers = {
    'User-Agent': 'Mozilla/5.0 (compatible; STIHLDecoder-LinkCheck/1.0; +https://www.stihldecoder.nl)',
    Accept: 'application/pdf,*/*;q=0.8'
  };
  const attempt = async (method) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        headers: method === 'GET' ? { ...headers, Range: 'bytes=0-0' } : headers,
        signal: controller.signal
      });
      if (method === 'GET' && res.body) {
        try { await res.body.cancel(); } catch { /* ignore */ }
      }
      return {
        status: res.ok ? 'OK' : 'FAILED',
        http_status: res.status,
        content_type: res.headers.get('content-type') || null,
        final_url: res.url || url,
        method,
        checked_at: checkedAt,
        error: res.ok ? null : `HTTP ${res.status}`
      };
    } catch (error) {
      return {
        status: 'FAILED',
        http_status: null,
        content_type: null,
        final_url: url,
        method,
        checked_at: checkedAt,
        error: error?.name === 'AbortError' ? 'TIMEOUT' : String(error?.message || error)
      };
    } finally {
      clearTimeout(timer);
    }
  };
  let head = await attempt('HEAD');
  if (head.status === 'OK') return head;
  if (head.http_status === 405 || head.http_status === 403 || head.http_status === 400) {
    const get = await attempt('GET');
    if (get.status === 'OK' || get.http_status !== 405) return get;
  }
  // The STIHL CDN occasionally throttles short bursts; retry once after a pause.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  head = await attempt('HEAD');
  if (head.status === 'OK') return head;
  if (head.http_status === 405 || head.http_status === 403 || head.http_status === 400) {
    const get = await attempt('GET');
    if (get.status === 'OK' || get.http_status !== 405) return get;
  }
  return head;
}

const urls = Object.values(registry.documents || {}).map((doc) => doc.url);
const pending = urls.filter((url) => {
  const existing = cache.checks[url];
  if (process.env.MANUAL_LINK_RECHECK === '1') return true;
  return !existing || (existing.status !== 'OK' && existing.http_status !== 404);
});
if (process.env.MANUAL_LINK_RECHECK === '1') cache.checks = {};
console.log(`Linkcheck: ${urls.length} URL's, ${pending.length} te controleren, concurrency ${CONCURRENCY}`);
let cursor = 0;
let done = 0;
let ok = 0;
let failed = 0;
async function worker() {
  while (true) {
    const index = cursor;
    cursor += 1;
    if (index >= pending.length) return;
    const url = pending[index];
    const result = await probe(url);
    cache.checks[url] = result;
    done += 1;
    if (result.status === 'OK') ok += 1; else failed += 1;
    if (done % 25 === 0 || done === pending.length) {
      save();
      console.log(`voortgang ${done}/${pending.length} ok=${ok} failed=${failed}`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length || 1) }, () => worker()));
save();
const all = Object.values(cache.checks);
console.log(JSON.stringify({
  checked_at: cache.checked_at,
  total_urls: urls.length,
  checked: all.length,
  ok: all.filter((c) => c.status === 'OK').length,
  failed: all.filter((c) => c.status !== 'OK').length,
  failed_urls: urls.filter((url) => cache.checks[url]?.status !== 'OK').slice(0, 20)
}, null, 2));
if (all.some((c) => c.status !== 'OK')) process.exitCode = 2;
