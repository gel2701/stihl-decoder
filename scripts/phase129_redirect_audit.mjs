#!/usr/bin/env node
/**
 * scripts/phase129_redirect_audit.mjs
 *
 * Read-only Phase 129 infrastructure audit (no affiliate links are opened):
 *  - actual redirect chain for HTTP apex, HTTPS apex and canonical www host;
 *  - HTTP status codes and edge/server headers;
 *  - canonical tags, og:url, hreflang;
 *  - sitemap index + every sitemap URL host;
 *  - internal links in a few representative public pages.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.resolve(ROOT, process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : 'output/phase129/redirect_audit.json');
const CANONICAL_ORIGIN = 'https://www.stihldecoder.nl';

async function trace(url, maxHops = 6) {
  const hops = [];
  let current = url;
  for (let i = 0; i < maxHops; i += 1) {
    let response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(25000),
        headers: { 'User-Agent': 'STIHLDecoder-Phase129-ReadOnly-Audit/1.0' }
      });
    } catch (error) {
      hops.push({ url: current, error: error.message });
      break;
    }
    const headers = {
      status: response.status,
      location: response.headers.get('location'),
      server: response.headers.get('server'),
      cf_ray: response.headers.get('cf-ray'),
      x_render_origin_server: response.headers.get('x-render-origin-server'),
      strict_transport_security: response.headers.get('strict-transport-security')
    };
    hops.push({ url: current, ...headers });
    if (response.status < 300 || response.status >= 400) break;
    const next = response.headers.get('location');
    if (!next) break;
    current = new URL(next, current).toString();
  }
  return { start: url, hops, final_url: hops[hops.length - 1]?.url || url, final_status: hops[hops.length - 1]?.status ?? null, redirect_count: hops.filter((h) => h.status >= 300 && h.status < 400).length };
}

function extractMeta(html, origin) {
  const canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)?.[1] || null;
  const ogUrl = html.match(/<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i)?.[1] || null;
  const hreflangs = [...html.matchAll(/<link[^>]+rel=["']alternate["'][^>]*hreflang=["']([^"']+)["'][^>]*href=["']([^"']+)["']/gi)]
    .map((m) => ({ hreflang: m[1], href: m[2] }));
  const internal = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    const href = m[1];
    if (/^(?:mailto:|tel:|javascript:|#)/i.test(href)) continue;
    let abs;
    try { abs = new URL(href, origin); } catch { continue; }
    if (!/^https?:$/.test(abs.protocol)) continue;
    internal.push({ href, absolute: abs.toString(), host: abs.hostname, protocol: abs.protocol });
  }
  const nonCanonicalAbsolute = internal.filter((link) => /stihldecoder\.nl$/i.test(link.host) && (link.host !== 'www.stihldecoder.nl' || link.protocol !== 'https:'));
  return {
    canonical,
    canonical_is_primary: canonical === `${CANONICAL_ORIGIN}/` ? true : (canonical ? canonical.startsWith(`${CANONICAL_ORIGIN}/`) : false),
    canonical_apex_or_http: Boolean(canonical && (/^http:\/\//i.test(canonical) || /^https?:\/\/stihldecoder\.nl/i.test(canonical))),
    og_url: ogUrl,
    hreflangs,
    anchors_total: internal.length,
    anchors_non_canonical_absolute: nonCanonicalAbsolute.length,
    anchors_non_canonical_examples: nonCanonicalAbsolute.slice(0, 10)
  };
}

async function main() {
  const chains = {
    http_apex_root: await trace('http://stihldecoder.nl/'),
    http_apex_path_query: await trace('http://stihldecoder.nl/phase129-redirect-check?utm_source=audit&x=1'),
    http_www_root: await trace('http://www.stihldecoder.nl/'),
    https_apex_path_query: await trace('https://stihldecoder.nl/phase129-redirect-check?utm_source=audit&x=1'),
    www_root: await trace(`${CANONICAL_ORIGIN}/`),
    www_de_model: await trace(`${CANONICAL_ORIGIN}/de/kettingzagen/ms-261/ersatzteile/`)
  };

  const pages = {};
  for (const [name, url] of Object.entries({
    home: `${CANONICAL_ORIGIN}/`,
    nl_model_parts: `${CANONICAL_ORIGIN}/kettingzagen/ms-261/onderdelen/`,
    de_model_parts: `${CANONICAL_ORIGIN}/de/kettingzagen/ms-261/ersatzteile/`,
    nl_part: `${CANONICAL_ORIGIN}/onderdeelnummer/11231200605/`,
    de_part: `${CANONICAL_ORIGIN}/de/ersatzteil/11231200605/`
  })) {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'STIHLDecoder-Phase129-ReadOnly-Audit/1.0' } });
    const html = await res.text();
    pages[name] = { url, status: res.status, ...extractMeta(html, CANONICAL_ORIGIN) };
  }

  const sitemapIndexRes = await fetch(`${CANONICAL_ORIGIN}/sitemap.xml`, { signal: AbortSignal.timeout(25000) });
  const sitemapIndexXml = await sitemapIndexRes.text();
  const sitemapLocs = [...sitemapIndexXml.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
  const sitemaps = [];
  let allUrls = 0;
  let nonCanonicalUrls = 0;
  const nonCanonicalExamples = [];
  for (const loc of sitemapLocs) {
    const res = await fetch(loc, { signal: AbortSignal.timeout(25000) });
    const xml = await res.text();
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gi)].map((m) => m[1].trim());
    const bad = urls.filter((u) => !u.startsWith(`${CANONICAL_ORIGIN}/`));
    allUrls += urls.length;
    nonCanonicalUrls += bad.length;
    if (bad.length) nonCanonicalExamples.push(...bad.slice(0, 5));
    sitemaps.push({ loc, status: res.status, url_count: urls.length, non_canonical_count: bad.length });
  }

  const output = {
    schema_version: 'phase129-redirect-audit-v1',
    phase: '129',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    expected_canonical_origin: CANONICAL_ORIGIN,
    chains,
    pages,
    sitemap: {
      index_status: sitemapIndexRes.status,
      index_loc: `${CANONICAL_ORIGIN}/sitemap.xml`,
      child_sitemaps: sitemaps,
      total_urls: allUrls,
      non_canonical_url_count: nonCanonicalUrls,
      non_canonical_examples: nonCanonicalExamples
    },
    edge_observations: {
      first_hop_server: chains.http_apex_root.hops[0]?.server || null,
      first_hop_cf_ray_present: Boolean(chains.http_apex_root.hops[0]?.cf_ray),
      second_hop_server: chains.https_apex_path_query.hops[0]?.server || null,
      second_hop_cf_ray_present: Boolean(chains.https_apex_path_query.hops[0]?.cf_ray),
      origin_server_on_www: chains.www_root.hops[0]?.x_render_origin_server || null,
      cloudflare_and_render_config_access: 'ACCESS_UNAVAILABLE_IN_WORKSPACE_AND_RENDER_API_401'
    }
  };
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    out: path.relative(ROOT, OUT_PATH),
    chains: Object.fromEntries(Object.entries(chains).map(([k, v]) => [k, { hops: v.hops.map((h) => ({ status: h.status, url: h.url, location: h.location, server: h.server })), final_status: v.final_status, redirect_count: v.redirect_count }])),
    pages: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, { status: v.status, canonical: v.canonical, canonical_is_primary: v.canonical_is_primary, canonical_apex_or_http: v.canonical_apex_or_http, anchors_total: v.anchors_total, anchors_non_canonical_absolute: v.anchors_non_canonical_absolute }])),
    sitemap: output.sitemap
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
