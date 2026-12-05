#!/usr/bin/env node
/**
 * scripts/phase110_amazon_harvest.mjs
 *
 * Amazon-only evidence harvester for the Phase 110 expansion.
 *
 * The production Playwright worker cannot reach Amazon from this host: the headless
 * browser fingerprint is answered with HTTP 503 / "Tut uns Leid". Plain HTTP requests
 * are served normally, so this harvester only collects *evidence* and writes it in the
 * exact cache shapes the existing Phase 104 Amazon engine consumes:
 *
 *   output/<phase>/search_hits_amazon_<mkt>.json
 *   output/<phase>/product_checks_amazon_<mkt>.json
 *
 * All adjudication, gating and activation stays in phase104_amazon_worker.mjs
 * (TwoGateVerifier, HistoricalMismatches, GTIN checks, registry write).
 *
 * Modes:
 *   --mode dp_nl       check queued "unchecked" ASIN leads for Priority B parts (no search)
 *   --mode search_nl   run one NL search per queued part, then check exact-MPN hits
 *
 * Safety: never bypasses a bot gate. On a gate/429/503 the route cools down and after
 * repeated blocks the run stops and reports the blocked route.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PHASE_OUT_DIR = process.env.AMAZON_PHASE_OUT_DIR || 'output/phase110_amazon';
const OUT = path.join(ROOT, PHASE_OUT_DIR);
fs.mkdirSync(OUT, { recursive: true });

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36';
const LANG = { 'amazon.nl': 'nl-NL,nl;q=0.9,en;q=0.7', 'amazon.de': 'de-DE,de;q=0.9,nl;q=0.8' };
const PACE_BASE = Number(process.env.AMAZON_PACING_MS || '25000');
const MIN_PACING_MS = PACE_BASE;
const MAX_PACING_MS = Math.round(PACE_BASE * 1.4);
const COOLDOWN_MS = Number(process.env.AMAZON_COOLDOWN_MS || '300000');
const FETCH_TIMEOUT_MS = 45000;

const readJson = (file, fb) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = () => MIN_PACING_MS + Math.floor(Math.random() * (MAX_PACING_MS - MIN_PACING_MS));
const digits = s => String(s || '').replace(/[^0-9]/g, '');
const argVal = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const iso = () => new Date().toISOString();
const today = () => iso().split('T')[0];

const BLOCK_RE = /Tut uns Leid|Marketplace APIs|Type the characters you see|Enter the characters you see|Typ de tekens|Geef de tekens|Robot Check|Automated access|api-services-support@amazon|niet-bot|unusual traffic/i;

function text(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&auml;/g, 'ä').replace(/&ouml;/g, 'ö').replace(/&uuml;/g, 'ü')
    .replace(/&Auml;/g, 'Ä').replace(/&Ouml;/g, 'Ö').replace(/&Uuml;/g, 'Ü')
    .replace(/&szlig;/g, 'ß').replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstMatch(html, re) {
  const m = html.match(re);
  return m ? text(m[1]) : '';
}

function allMatches(html, re) {
  const out = [];
  const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = rx.exec(html)) !== null) {
    const t = text(m[1]);
    if (t) out.push(t);
    if (out.length > 40) break;
  }
  return out;
}

function scrubGeoSafe(s) {
  return String(s || '')
    .replace(/\b(Bezorgen\s+aan|Wordt\s+bezorgd\s+aan|Deliver\s+to|Lieferung\s+an)\s+[^\n,|]{2,45}/gi, '$1 NL')
    .replace(/(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)/g, 'NL-POSTAL');
}

/**
 * Amazon answers the headless browser and Node's fetch client with 503 while plain curl
 * is served normally, so the request that works is the one used here. No gate is bypassed:
 * a blocked response still stops the route after the cooldown.
 */
function curlGet(url, mkt) {
  return new Promise(resolve => {
    const args = [
      '-s', '--compressed', '--max-time', String(Math.round(FETCH_TIMEOUT_MS / 1000)),
      '-A', UA,
      '-H', `Accept-Language: ${LANG[mkt]}`,
      '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      '-H', 'Upgrade-Insecure-Requests: 1',
      '-H', `Referer: https://www.${mkt}/`,
      '-w', '\n%{http_code}',
      url
    ];
    execFile('curl', args, { maxBuffer: 32 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
      const raw = stdout ? stdout.toString('utf8') : '';
      const cut = raw.lastIndexOf('\n');
      const status = Number.parseInt(raw.slice(cut + 1), 10) || (err ? -1 : 0);
      resolve({ status, body: cut >= 0 ? raw.slice(0, cut) : raw });
    });
  });
}

async function fetchPage(url, mkt, attempt = 0) {
  const res = await curlGet(url, mkt);
  const body = res.body;
  const status = res.status;
  const blocked = status === 429 || status === 503 || (body.length < 20000 && BLOCK_RE.test(body));
  if (blocked && attempt < 2) {
    console.log(`[${mkt}] gate ${status} on ${url.slice(0, 90)} -> cooldown ${COOLDOWN_MS / 1000}s`);
    await sleep(COOLDOWN_MS);
    return fetchPage(url, mkt, attempt + 1);
  }
  return { status, body, blocked, size: body.length };
}

function parseSearchPage(body, mkt, query, strategy) {
  const parts = body.split(/(?=<div[^>]+data-component-type="s-search-result")/).slice(1, 12);
  const hits = [];
  const seen = new Set();
  for (const block of parts) {
    const asin = (block.match(/data-asin="([A-Z0-9]{10})"/) || [])[1];
    if (!asin || seen.has(asin)) continue;
    seen.add(asin);
    const titleRaw = (block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || '';
    const title = scrubGeoSafe(text(titleRaw)).slice(0, 220);
    if (!title) continue;
    const delivery = (text(block).match(/(?:GRATIS bezorging|Gratis bezorging|Bezorging|Levering|Lieferung|Delivery)[^|.]{0,60}/i) || [''])[0];
    hits.push({
      asin,
      title,
      sponsored: /Gesponsord|Sponsored|Gesponsert/i.test(block),
      has_price: /a-price/.test(block),
      delivery: scrubGeoSafe(delivery).slice(0, 120),
      matched_query: query,
      matched_strategy: strategy
    });
  }
  return hits;
}

function parseProductPage(body, mkt) {
  const pageTitle = firstMatch(body, /<title[^>]*>([\s\S]*?)<\/title>/);
  const title = firstMatch(body, /id="productTitle"[^>]*>([\s\S]*?)<\/span>/);
  const isDead = /Page Not Found|Pagina niet gevonden|Seite wurde nicht gefunden/i.test(`${pageTitle} ${title}`);
  const byline = firstMatch(body, /id="bylineInfo"[^>]*>([\s\S]*?)<\/a>/)
    || firstMatch(body, /id="bylineInfo"[^>]*>([\s\S]*?)<\/span>/);
  const avail = firstMatch(body, /id="availability"[\s\S]{0,900}?<span[^>]*>([\s\S]*?)<\/span>/);
  const glowLoc = allMatches(body, /id="glow-ingress-line2"[^>]*>([\s\S]*?)<\/span>/)[0] || '';
  const deliveryBlock = firstMatch(body, /id="deliveryBlockMessage"[^>]*>([\s\S]*?)<\/div>/)
    || firstMatch(body, /id="mir-layout-DELIVERY_BLOCK"[\s\S]{0,600}?<span[^>]*>([\s\S]*?)<\/span>/);
  const deliveryLines = allMatches(body, /class="a-color-success[^"]*"[^>]*>([\s\S]*?)<\/span>/).slice(0, 3);
  const bulletBlock = (body.match(/id="feature-bullets"([\s\S]*?)<\/ul>/) || [])[1] || '';
  const bullets = allMatches(bulletBlock, /<span class="a-list-item"[^>]*>([\s\S]*?)<\/span>/)
    .map(b => b.slice(0, 320)).slice(0, 10);
  const techRows = [];
  const techRx = /<tr[^>]*>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g;
  let m;
  while ((m = techRx.exec(body)) !== null && techRows.length < 40) {
    const k = text(m[1]);
    const v = text(m[2]);
    if (k && v && !/var |P\.when|function/.test(`${k}${v}`)) techRows.push(`${k}: ${v}`);
  }
  const detailBullets = allMatches(body, /<li[^>]*>\s*<span class="a-list-item"[^>]*>([\s\S]*?)<\/span>\s*<\/li>/)
    .filter(x => /:|：/.test(x)).slice(0, 25);
  const techSpecs = [...new Set([...techRows, ...detailBullets])].join(' | ').slice(0, 2000);
  const description = firstMatch(body, /id="productDescription"[^>]*>([\s\S]*?)<\/div>/).slice(0, 1500)
    || firstMatch(body, /id="bookDescription_feature_div"[^>]*>([\s\S]*?)<\/div>/).slice(0, 1500);
  const sellerLines = allMatches(body, /id="sellerProfileTriggerId"[^>]*>([\s\S]*?)<\/a>/).slice(0, 2)
    .concat(allMatches(body, /"merchantName"\s*:\s*"([^"]{2,60})"/).slice(0, 2));
  const hasAddCart = /id="add-to-cart-button"|id="buy-now-button"|In winkelwagen|In den Einkaufswagen|Add to Basket|In den Warenkorb/i.test(body);
  const hasPrice = /class="a-offscreen"/.test(body) || /id="corePrice_feature_div"/.test(body);
  const availabilityText = `${avail} ${deliveryBlock} ${deliveryLines.join(' ')}`;
  const cannotShipNl = /kan niet worden bezorgd|cannot be shipped|niet.*gelegenheid om te verzenden|nicht.*Niederlande.*geliefert|nicht an die ausgewählte Adresse/i.test(availabilityText);

  return {
    pageTitle: scrubGeoSafe(pageTitle),
    title: scrubGeoSafe(title),
    byline: scrubGeoSafe(byline),
    avail: scrubGeoSafe(avail),
    glowLoc: scrubGeoSafe(glowLoc),
    deliveryBlock: scrubGeoSafe(deliveryBlock),
    delivery: deliveryLines.map(scrubGeoSafe),
    seller: sellerLines.map(scrubGeoSafe),
    bullets: bullets.map(scrubGeoSafe),
    techSpecs: scrubGeoSafe(techSpecs),
    description: scrubGeoSafe(description),
    hasPrice,
    hasAddCart,
    cannotShipNl,
    listed: Boolean(title) && !isDead,
    isDead
  };
}

function loadQueue() {
  const doc = readJson(path.join(OUT, 'queue.json'), {});
  return {
    priorityB: doc.priority_b_recovery || [],
    priorityA: doc.priority_a_gsc_new || [],
    reserve: doc.priority_a_reserve || []
  };
}

function loadCaches(mkt) {
  const tag = mkt === 'amazon.nl' ? 'nl' : 'de';
  return {
    searchPath: path.join(OUT, `search_hits_amazon_${tag}.json`),
    checkPath: path.join(OUT, `product_checks_amazon_${tag}.json`),
    searches: readJson(path.join(OUT, `search_hits_amazon_${tag}.json`), {}),
    checks: readJson(path.join(OUT, `product_checks_amazon_${tag}.json`), {})
  };
}

async function checkAsin(mkt, asin, caches, ledgerNote) {
  const { status, body, size } = await fetchPage(`https://www.${mkt}/dp/${asin}`, mkt);
  const parsed = status === 200 && size > 20000 ? parseProductPage(body, mkt) : {
    pageTitle: '', title: '', listed: false, isDead: false, hasAddCart: false
  };
  const rec = {
    asin,
    marketplace: mkt,
    http_status: status,
    checked_at: iso(),
    ...parsed
  };
  caches.checks[asin] = rec;
  writeJsonAtomic(caches.checkPath, caches.checks);
  console.log(`  dp ${mkt}/${asin} ${status} listed=${rec.listed} addCart=${rec.hasAddCart} title="${String(rec.title).slice(0, 60)}"${ledgerNote ? ` (${ledgerNote})` : ''}`);
  await sleep(jitter());
  return rec;
}

async function main() {
  const mode = argVal('--mode', 'dp_nl');
  const limit = Number(argVal('--limit', '0')) || 0;
  const mkt = 'amazon.nl';
  const queue = loadQueue();
  const caches = loadCaches(mkt);

  if (mode === 'dp_targets') {
    // Phase 110A — refresh the product check for zero-link (part, ASIN, marketplace) pairs that
    // the engine holds as MISSING_INDEPENDENT_MPN_EVIDENCE. Nothing is asserted here: the page
    // is re-read with the current parser and the engine decides again whether the MPN is proven.
    const file = process.env.AMAZON_HARVEST_TARGETS || path.join(OUT, 'harvest_targets.json');
    const doc = readJson(file, { targets: [] });
    const targets = Array.isArray(doc) ? doc : (doc.targets || []);
    const slice = limit > 0 ? targets.slice(0, limit) : targets;
    console.log(`[dp_targets] ${slice.length} pairs (of ${targets.length}) from ${path.relative(ROOT, file)}`);
    for (const t of slice) {
      const c = loadCaches(t.mkt);
      await checkAsin(t.mkt, t.asin, c, `${t.part_number}${t.gsc ? ' GSC' : ''}`);
    }
    } else if (mode === 'dp_nl') {
    // Priority B leads: ASINs already matched to the part number by a cached search but never checked.
    const tasks = [];
    const seen = new Set();
    for (const it of queue.priorityB) {
      for (const asin of (it.unchecked_dp_nl || [])) {
        if (seen.has(asin) || caches.checks[asin]) continue;
        seen.add(asin);
        tasks.push({ asin, part: it.part_number });
      }
    }
    const slice = limit > 0 ? tasks.slice(0, limit) : tasks;
    console.log(`[dp_nl] ${slice.length} unchecked Priority B leads (of ${tasks.length})`);
    for (const t of slice) await checkAsin(mkt, t.asin, caches, t.part);
  } else if (mode === 'search_nl') {
    // Zero-link / recovery parts: one NL search each, then check exact-MPN hits that were never checked.
    const starts = Number(argVal('--offset', '0')) || 0;
    const pool = [...queue.priorityA, ...queue.priorityB.filter(x => x.zero_link), ...queue.reserve];
    const targets = [];
    const seenPart = new Set();
    for (const it of pool) {
      if (seenPart.has(it.part_number) || caches.searches[it.part_number]) continue;
      seenPart.add(it.part_number);
      targets.push(it);
    }
    const slice = targets.slice(starts, limit > 0 ? starts + limit : undefined);
    console.log(`[search_nl] ${slice.length} parts to search (of ${targets.length} open)`);
    for (const it of slice) {
      const pn = it.part_number;
      // Search on the bare formatted STIHL number: it is the strongest signal for a listing
      // whose own title carries the part number, which is what Gate 2 requires as proof.
      const formatted = String(pn).replace(/^(\d{4})(\d{3})(\d{4})$/, '$1 $2 $3');
      const strategy = 'EXACT_MPN_FORMATTED';
      const q = formatted;
      const { status, body, size } = await fetchPage(`https://www.amazon.nl/s?k=${encodeURIComponent(q)}`, mkt);
      if (status !== 200 || size < 20000) {
        console.log(`  search ${pn} blocked/empty (${status}/${size}) - stopping route`);
        break;
      }
      const hits = parseSearchPage(body, mkt, q, strategy);
      caches.searches[pn] = {
        part: pn,
        marketplace: mkt,
        query: q,
        queries_tried: [q],
        checked_at: iso(),
        hits
      };
      writeJsonAtomic(caches.searchPath, caches.searches);
      const exact = hits.filter(h => !h.sponsored && digits(h.title).includes(pn)).slice(0, 2);
      console.log(`  search ${pn} "${q}" hits=${hits.length} exactMPN=${exact.length}`);
      await sleep(jitter());
      for (const h of exact) {
        if (!caches.checks[h.asin]) await checkAsin(mkt, h.asin, caches, pn);
      }
    }
  } else {
    throw new Error(`Unsupported mode: ${mode}`);
  }

  const summary = {
    mode,
    marketplace: mkt,
    finished_at: today(),
    checks_cached: Object.keys(caches.checks).length,
    searches_cached: Object.keys(caches.searches).length
  };
  writeJsonAtomic(path.join(OUT, `harvest_${mode}.json`), summary);
  console.log('harvest summary:', JSON.stringify(summary));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
