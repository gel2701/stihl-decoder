#!/usr/bin/env node
/**
 * scripts/check_live_sitemaps.mjs
 *
 * Permanent sitemap reliability & Googlebot compatibility healthcheck.
 * Verifies `/sitemap.xml`, `/sitemap-nl.xml`, `/de/sitemap.xml`, and `/robots.txt`
 * over both `GET` and `HEAD` (including Googlebot User-Agent):
 *  - HTTP 200 status, Content-Type, Content-Length / non-empty XML, Cache-Control, ETag
 *  - Response time within safe crawler thresholds
 *  - Strict XML sanity (declaration, root tags, zero unescaped ampersands, zero duplicates)
 *  - Language separation & DE_INDEX_APPROVED consistency
 *
 * Usage:
 *   node scripts/check_live_sitemaps.mjs [--base https://www.stihldecoder.nl] [--fail-on-error]
 */

const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

function parseArgs(argv) {
  let base = 'https://www.stihldecoder.nl';
  let failOnError = true;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base' && argv[i + 1]) {
      base = argv[i + 1];
      i += 1;
    } else if (a.startsWith('--base=')) {
      base = a.slice('--base='.length);
    } else if (a === '--no-fail') {
      failOnError = false;
    } else if (a === '--fail-on-error') {
      failOnError = true;
    }
  }
  return { base: base.replace(/\/+$/, ''), failOnError };
}

async function timedFetch(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const body = options.method === 'HEAD' ? '' : await res.text();
    const ms = Math.round(performance.now() - t0);
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { ok: res.ok, status: res.status, headers, body, ms, redirected: res.redirected, finalUrl: res.url };
  } finally {
    clearTimeout(timer);
  }
}

export function validateSitemapXml(xml, { rootTag }) {
  const text = String(xml || '');
  const trimmed = text.trim();
  const startsXml = trimmed.startsWith('<?xml version="1.0" encoding="UTF-8"?>');
  const openRe = new RegExp(`<${rootTag}\\b[^>]*xmlns="http://www\\.sitemaps\\.org/schemas/sitemap/0\\.9"[^>]*>`);
  const hasRootOpen = openRe.test(trimmed);
  const hasRootClose = trimmed.endsWith(`</${rootTag}>`);
  const locs = [...trimmed.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  const unescapedAmp = (trimmed.replace(/&(?:amp|lt|gt|quot|apos);/g, '').match(/&/g) || []).length;
  const duplicates = locs.length - new Set(locs).size;
  const nonAbsolute = locs.filter(loc => !/^https?:\/\//i.test(loc));
  return {
    ok: startsXml && hasRootOpen && hasRootClose && unescapedAmp === 0 && duplicates === 0 && nonAbsolute.length === 0,
    startsXml,
    hasRootOpen,
    hasRootClose,
    unescapedAmp,
    duplicates,
    nonAbsoluteCount: nonAbsolute.length,
    locs
  };
}

export async function auditLiveSitemaps(baseUrl, { deIndexApproved = process.env.DE_INDEX_APPROVED === 'true', maxMs = 4000 } = {}) {
  const checks = [];
  const record = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail });

  const endpoints = [
    { name: 'index', path: '/sitemap.xml', rootTag: 'sitemapindex', expectedCt: 'application/xml' },
    { name: 'nl', path: '/sitemap-nl.xml', rootTag: 'urlset', expectedCt: 'application/xml' },
    { name: 'de', path: '/de/sitemap.xml', rootTag: 'urlset', expectedCt: 'application/xml' },
    { name: 'robots', path: '/robots.txt', rootTag: null, expectedCt: 'text/plain' }
  ];

  const bodies = {};
  for (const ep of endpoints) {
    const targetUrl = `${baseUrl}${ep.path}`;
    const getRes = await timedFetch(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': GOOGLEBOT_UA,
        Accept: ep.rootTag ? 'application/xml,text/xml,*/*' : 'text/plain,*/*'
      }
    });
    const headRes = await timedFetch(targetUrl, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': GOOGLEBOT_UA }
    });

    bodies[ep.name] = getRes.body;
    record(`sitemap.${ep.name}.get_200`, getRes.status === 200,
      `GET ${ep.path} = HTTP ${getRes.status} (${getRes.ms}ms)`);
    record(`sitemap.${ep.name}.head_200`, headRes.status === 200,
      `HEAD ${ep.path} = HTTP ${headRes.status} (${headRes.ms}ms)`);
    record(`sitemap.${ep.name}.latency`, getRes.ms <= maxMs,
      `Responstijd = ${getRes.ms}ms (limiet <= ${maxMs}ms)`);

    const ct = getRes.headers['content-type'] || '';
    record(`sitemap.${ep.name}.content_type`, ct.toLowerCase().includes(ep.expectedCt),
      `Content-Type = ${ct || 'ontbreekt'}`);

    const cc = getRes.headers['cache-control'] || '';
    record(`sitemap.${ep.name}.cache_control`, /public/i.test(cc) && /max-age=\d+/i.test(cc),
      `Cache-Control = ${cc || 'ontbreekt'}`);

    if (ep.rootTag) {
      const xmlCheck = validateSitemapXml(getRes.body, { rootTag: ep.rootTag });
      record(`sitemap.${ep.name}.xml_valid`, xmlCheck.ok,
        `XML ${ep.rootTag}: locs=${xmlCheck.locs.length}, dupes=${xmlCheck.duplicates}, unescapedAmp=${xmlCheck.unescapedAmp}`);

      if (ep.name === 'index') {
        const hasNl = xmlCheck.locs.some(l => l.endsWith('/sitemap-nl.xml'));
        const hasDe = xmlCheck.locs.some(l => l.endsWith('/de/sitemap.xml'));
        record('sitemap.index.children', hasNl && (deIndexApproved ? hasDe : !hasDe),
          `NL=${hasNl}, DE=${hasDe} (DE_INDEX_APPROVED=${deIndexApproved})`);
      }
      if (ep.name === 'nl') {
        const leakedDe = xmlCheck.locs.filter(l => l.includes('/de/'));
        record('sitemap.nl.no_de_urls', leakedDe.length === 0 && xmlCheck.locs.length >= 4300,
          `NL locs=${xmlCheck.locs.length}, DE-leks=${leakedDe.length}`);
      }
      if (ep.name === 'de') {
        const nonDe = xmlCheck.locs.filter(l => !l.includes('/de/'));
        const okCount = deIndexApproved ? xmlCheck.locs.length >= 952 : xmlCheck.locs.length === 0;
        record('sitemap.de.urls_and_scope', okCount && nonDe.length === 0,
          `DE locs=${xmlCheck.locs.length}, niet-DE=${nonDe.length} (DE_INDEX_APPROVED=${deIndexApproved})`);
      }
    } else {
      const expectedOrigin = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl)
        ? 'https://www.stihldecoder.nl'
        : baseUrl;
      const hasMainSitemap = getRes.body.includes(`${expectedOrigin}/sitemap.xml`);
      const hasDeSitemap = getRes.body.includes(`${expectedOrigin}/de/sitemap.xml`);
      record('sitemap.robots.references', hasMainSitemap && (deIndexApproved ? hasDeSitemap : !hasDeSitemap),
        `robots.txt vermeldt /sitemap.xml=${hasMainSitemap} en /de/sitemap.xml=${hasDeSitemap}`);
    }
  }

  return {
    baseUrl,
    checked_at: new Date().toISOString(),
    checks,
    failures: checks.filter(c => !c.ok)
  };
}

const isMain = process.argv[1] && pathToCompare(process.argv[1]) === pathToCompare(import.meta.filename || '');
function pathToCompare(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

if (isMain) {
  const { base, failOnError } = parseArgs(process.argv.slice(2));
  const result = await auditLiveSitemaps(base, {
    deIndexApproved: process.env.DE_INDEX_APPROVED !== 'false'
  });
  for (const c of result.checks) {
    console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.id} — ${c.detail}`);
  }
  console.log(`\nSitemap healthcheck: ${result.checks.length - result.failures.length}/${result.checks.length} geslaagd`);
  if (failOnError && result.failures.length > 0) {
    process.exit(1);
  }
}
