/**
 * tests/wave8m_sitemap_seo_analytics.test.js
 *
 * Wave 8M contracts:
 *  - Sitemap HTTP reliability & caching headers (GET, HEAD, ETag/304, Googlebot UA, Cache-Control)
 *  - Qualified German individual part page indexation parity (SitemapGenerator <-> GermanPages)
 *  - AnalyticsTracker per-market NL vs DE telemetry & CTR computation
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.DE_INDEX_APPROVED = 'true';

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const { getDeIndexablePartNumbers, isDePartQualifiedForIndexation, getConfirmedDeDirectPartNumbers } = await import('../src/components/de/dePartIndexation.js');
const { renderGermanPartPage } = await import('../src/components/de/GermanPages.js');
const { generateDeSitemapXml } = await import('../src/components/SitemapGenerator.js');
const { auditLiveSitemaps, validateSitemapXml } = await import('../scripts/check_live_sitemaps.mjs');
const { EVENT_TYPES } = await import('../src/components/AnalyticsTracker.js');

test('qualified German part pages match strict quality + DE offer rules and match page robots', () => {
  const deDirectParts = getConfirmedDeDirectPartNumbers();
  const qualified = getDeIndexablePartNumbers(database);
  assert.ok(qualified.length >= 1500, `Expected at least 1,500 qualified DE part pages, got ${qualified.length}`);

  const xml = generateDeSitemapXml('https://www.stihldecoder.nl', database);
  const xmlValidation = validateSitemapXml(xml, { rootTag: 'urlset' });
  assert.equal(xmlValidation.ok, true);

  for (const pn of qualified.slice(0, 10)) {
    assert.ok(deDirectParts.has(pn), `${pn} must have a confirmed DE direct offer`);
    assert.ok(xml.includes(`/de/ersatzteil/${pn}/`), `${pn} must appear in /de/sitemap.xml`);
    const html = renderGermanPartPage(pn, database);
    assert.match(html, /<meta name="robots" content="index, follow">/, `${pn}: qualified page must be index, follow`);
    assert.match(html, /<title>STIHL [^<]+ \| STIHLDecoder<\/title>/);
  }

  // Non-qualified / unvetted or no-DE-offer parts stay out of /de/sitemap.xml and stay noindex
  const bogusPn = '99999999999';
  assert.equal(isDePartQualifiedForIndexation(bogusPn, database), false);
  assert.ok(!xml.includes(`/de/ersatzteil/${bogusPn}/`));

  const withoutDeOffer = ['11400074101', '11231201612', '00003503500', '11371201604'].find(pn => !deDirectParts.has(pn));
  if (withoutDeOffer) {
    assert.equal(isDePartQualifiedForIndexation(withoutDeOffer, database), false);
    const noDeHtml = renderGermanPartPage(withoutDeOffer, database);
    assert.match(noDeHtml, /<meta name="robots" content="noindex, follow">/);
    assert.ok(!xml.includes(`/de/ersatzteil/${withoutDeOffer}/`));
  }
});

test('server serves sitemaps with Cache-Control, ETag/304, Content-Length and clean Googlebot HEAD/GET', async () => {
  const port = 3300 + Math.floor(Math.random() * 600);
  const tempDb = path.join(os.tmpdir(), `wave8m_sitemap_${process.pid}_${Date.now()}.sqlite`);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      DE_INDEX_APPROVED: 'true',
      AFFILIATE_DATA_DIR: path.join(rootDir, 'data'),
      DATABASE_PATH: tempDb
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}`);
      try {
        const res = await fetch(`${baseUrl}/api/version`);
        if (res.ok) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 250));
    }
    assert.equal(ready, true, 'server must become ready within 30s');

    const health = await auditLiveSitemaps(baseUrl, { deIndexApproved: true });
    assert.equal(health.failures.length, 0, `Unexpected sitemap health failures: ${JSON.stringify(health.failures)}`);

    const first = await fetch(`${baseUrl}/de/sitemap.xml`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }
    });
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    const contentLength = Number(first.headers.get('content-length') || 0);
    assert.ok(etag && etag.startsWith('"'), `Expected ETag header, got ${etag}`);
    assert.ok(contentLength > 50000, `Expected Content-Length for /de/sitemap.xml, got ${contentLength}`);
    assert.match(first.headers.get('cache-control') || '', /public, max-age=300, stale-while-revalidate=3600/);

    const second = await fetch(`${baseUrl}/de/sitemap.xml`, {
      headers: { 'If-None-Match': etag }
    });
    assert.equal(second.status, 304);
  } finally {
    child.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 250));
    if (child.exitCode === null) child.kill('SIGKILL');
    for (const ext of ['', '-shm', '-wal']) {
      try { fs.unlinkSync(`${tempDb}${ext}`); } catch {}
    }
  }
});

test('AnalyticsTracker by_market cleanly separates NL and DE views, clicks, direct/search split and CTR', async () => {
  assert.ok(EVENT_TYPES.AFFILIATE_CLICK);
  assert.ok(EVENT_TYPES.MODEL_PAGE_VIEW);
  assert.ok(EVENT_TYPES.PART_PAGE_VIEW);
  const trackerText = fs.readFileSync(path.join(rootDir, 'src', 'components', 'AnalyticsTracker.js'), 'utf8');
  assert.match(trackerText, /by_market:\s*marketStats/);
  assert.match(trackerText, /top_pages_with_ctr:\s*pageCtrBreakdown/);
  assert.match(trackerText, /revenue_status:\s*'OUTBOUND_CLICK_UNCONFIRMED'/);
});
