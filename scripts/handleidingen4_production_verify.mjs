#!/usr/bin/env node
/**
 * HANDLEIDINGEN-4 — read-only production verification.
 * Verifies >= 30 models across all machine categories in NL and DE, exact
 * manual evidence, proven part compatibility, market-valid affiliate buttons,
 * compact extra details, variant handling, mobile rendering, passport/garage
 * and preservation of existing SEO and affiliate baseline.
 * Opens no affiliate links and changes no data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

process.env.AMAZON_DIRECT_ASIN_ENABLED = process.env.AMAZON_DIRECT_ASIN_ENABLED || 'true';

const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const EXPECTED_COMMIT = process.env.EXPECTED_COMMIT || '';
const OUT_DIR = path.resolve('output/handleidingen-4');
const BASELINE_FILE = path.join(OUT_DIR, 'pre_release_affiliate_baseline.json');
const CAPTURE_BASELINE = process.argv.includes('--capture-baseline');

const results = [];
function check(name, condition, detail = '') {
  const passed = Boolean(condition);
  results.push({ name, passed, detail: String(detail || '').slice(0, 500) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${!passed && detail ? ` — ${detail}` : ''}`);
  return passed;
}
const readJson = (rel) => JSON.parse(fs.readFileSync(path.resolve(rel), 'utf8'));

async function request(route, { timeout = 30000 } = {}) {
  const started = Date.now();
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen4-check/1.0' }
  });
  const text = await res.text();
  return { route, status: res.status, headers: Object.fromEntries(res.headers.entries()), text, ms: Date.now() - started, bytes: Buffer.byteLength(text) };
}

function extractSection(html) {
  return (html.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
}
function visibleText(html) {
  return html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

// 32 models spread over all six categories, all published on NL and DE.
const MODELS = [
  // Kettingzagen (10)
  'ms-170', 'ms-171', 'ms-180', 'ms-230', 'ms-250', 'ms-261', 'ms-271', 'ms-400', 'ms-881', 'ms-201-t',
  // Bosmaaiers (8)
  'fs-55', 'fs-55-r', 'fs-100', 'fs-240', 'fs-300', 'fs-350', 'fs-450', 'fs-460',
  // Heggenscharen (4)
  'hs-45', 'hs-46', 'hs-82-r', 'hl-45',
  // Bladblazers (6)
  'bg-56', 'bg-86', 'br-430', 'br-420', 'br-450', 'br-600',
  // Doorslijpers (3)
  'ts-420', 'ts-700', 'ts-800',
  // Nevelspuiten (1)
  'sr-420'
];

const maintenance = readJson('data/maintenance_commerce.json');
const db = readJson('data/stihl_database.json');
db.public_evidence = readJson('data/public_evidence_facts.json');
db.verified_specifications = readJson('data/verified_technical_specifications_registry.json');
const bySlug = Object.fromEntries(db.models.map((m) => [String(m.slug).toLowerCase(), m]));

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Capture a read-only affiliate baseline before release (no offer links opened).
  if (CAPTURE_BASELINE) {
    const res = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`baseline capture failed: HTTP ${res.status}`);
    const json = await res.json();
    const summary = json.summary || json;
    const versionRes = await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) });
    const version = await versionRes.json();
    const baseline = {
      captured_at: new Date().toISOString(),
      production_commit: version.commit || null,
      active_offers_total: Number(summary.active_offers_total ?? summary.total_active_offers ?? summary.total_active ?? NaN),
      active_amazon_total: Number(summary.active_amazon_total ?? summary.amazon_active_total ?? summary.amazon_active ?? NaN),
      active_ebay_total: Number(summary.active_ebay_total ?? summary.ebay_active_total ?? summary.ebay_active ?? NaN),
      unique_parts_count: Number(summary.unique_parts_count ?? summary.unique_buyable_parts_count ?? summary.unique_parts ?? NaN),
      summary
    };
    fs.writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2) + '\n');
    console.log(`BASELINE_CAPTURED active=${baseline.active_offers_total} unique=${baseline.unique_parts_count} commit=${baseline.production_commit}`);
    return;
  }

  const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
  const { renderGermanModelPage } = await import('../src/components/de/GermanPages.js');

  const versionRes = await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) });
  const version = await versionRes.json();
  if (EXPECTED_COMMIT) check('production commit matches expected merge SHA', version.commit === EXPECTED_COMMIT, `${version.commit} !== ${EXPECTED_COMMIT}`);
  else check('production commit is a full SHA', /^[0-9a-f]{40}$/.test(version.commit || ''), version.commit);
  check('production environment and database', version.environment === 'production' && version.database?.connected === true && version.database?.persistent === true, JSON.stringify({ environment: version.environment, db: version.database }));

  // Affiliate preservation against the pre-release snapshot.
  const baseline = fs.existsSync(BASELINE_FILE) ? readJson(BASELINE_FILE) : null;
  let buySummary = {};
  try {
    const res = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
    if (res.ok) {
      const json = await res.json();
      buySummary = json.summary || json;
    }
  } catch { /* handled by checks below */ }
  const activeTotal = Number(buySummary.active_offers_total ?? buySummary.total_active_offers ?? buySummary.total_active ?? NaN);
  const uniqueParts = Number(buySummary.unique_parts_count ?? buySummary.unique_buyable_parts_count ?? buySummary.unique_parts ?? NaN);
  check('affiliate baseline present for pre/post comparison', Boolean(baseline), BASELINE_FILE);
  check('ACTIVE affiliate offers preserved after release',
    Number.isFinite(activeTotal) && (!baseline || activeTotal >= Number(baseline.active_offers_total || 0)),
    `active=${activeTotal} baseline=${baseline?.active_offers_total ?? 'n/a'}`);
  check('unique buyable parts not regressed after release',
    Number.isFinite(uniqueParts) && (!baseline || uniqueParts >= Number(baseline.unique_parts_count || 0)),
    `unique=${uniqueParts} baseline=${baseline?.unique_parts_count ?? 'n/a'}`);
  if (baseline) {
    check('affiliate registry did not regress versus pre-release baseline',
      activeTotal >= Number(baseline.active_offers_total) && uniqueParts >= Number(baseline.unique_parts_count),
      `active delta=${activeTotal - Number(baseline.active_offers_total)}, unique delta=${uniqueParts - Number(baseline.unique_parts_count)}`);
  }

  const modelDetails = [];
  let nlModelsVerified = 0;
  let deModelsVerified = 0;
  let buttonsNl = 0;
  let buttonsDe = 0;
  const seenParts = new Set();
  const seenButtonParts = new Set();
  let nlModelsWithButtons = 0;
  let deModelsWithButtons = 0;
  let detailsModelsNl = 0;

  for (const slug of MODELS) {
    const model = bySlug[slug];
    const data = maintenance.models[slug];
    if (!model || !data) {
      check(`local maintenance data for ${slug}`, false, 'missing model/data');
      continue;
    }
    const page = readJson('data/official_manuals_registry.json').model_pages[slug];
    const nlUrl = page?.page_url || `/stihl/${slug}/`;
    const deUrl = `/de${nlUrl}`;
    const [nl, de] = await Promise.all([request(nlUrl), request(deUrl)]);
    const nlSection = extractSection(nl.text);
    const deSection = extractSection(de.text);
    const expectedNl = extractSection(renderModelPageHtml(model, db));
    const expectedDe = extractSection(renderGermanModelPage(model, db));

    const verifyPage = ({ slug, lang, res, section, expected, url, modelData }) => {
      const isDe = lang === 'de';
      const title = isDe ? 'Wartung und passende Teile' : 'Onderhoud en passende onderdelen';
      const locale = isDe ? 'de' : 'nl';
      const market = isDe ? 'DE' : 'NL';
      const marketHosts = isDe ? ['amazon.de', 'ebay.de'] : ['amazon.nl', 'ebay.nl'];
      const partPrefix = isDe ? '/de/ersatzteil/' : '/onderdeelnummer/';
      const sec = section || '';
      const exp = expected || '';
      const primarySec = sec.split(/<details[^>]*data-maintenance-more="true"/)[0];
      const dataItems = Array.isArray(modelData?.items) ? modelData.items : [];
      const dataItemByKey = new Map(dataItems.map((i) => [i.key, i]));
      const dataPartNumbers = new Set();
      for (const item of dataItems) for (const p of item.parts || []) dataPartNumbers.add(p.part_number);
      const parseItemBlocks = (html) => {
        const blocks = new Map();
        for (const m of html.matchAll(/data-maintenance-item="([^"]+)"([\s\S]*?)(?=data-maintenance-item="|$)/g)) blocks.set(m[1], m[2]);
        return blocks;
      };
      const prodBlocks = parseItemBlocks(primarySec);
      const expParts = [...exp.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
      const prodParts = [...sec.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
      const primaryParts = [...primarySec.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
      const expItems = [...new Set([...exp.matchAll(/data-maintenance-item="([^"]+)"/g)].map((m) => m[1]))].sort();
      const prodItems = [...new Set([...sec.matchAll(/data-maintenance-item="([^"]+)"/g)].map((m) => m[1]))].sort();
      const prodDirect = [...sec.matchAll(/data-maintenance-part="(\d+)"[^>]*data-direct-offer="true"/g)].map((m) => m[1]);
      const expManuals = [...exp.matchAll(/data-maintenance-manual-link="true"[^>]*data-manual-document="([^"]*)" data-manual-page="([^"]*)"/g)].map((m) => `${m[1]}#${m[2]}`).sort();
      const prodManuals = [...sec.matchAll(/data-maintenance-manual-link="true"[^>]*data-manual-document="([^"]*)" data-manual-page="([^"]*)"/g)].map((m) => `${m[1]}#${m[2]}`).sort();
      const allManualAnchors = [...sec.matchAll(/<a\b[^>]*data-maintenance-manual-link="true"[^>]*>/g)].map((m) => m[0]);
      const prodManualHrefs = allManualAnchors.map((tag) => ({
        href: ((tag.match(/href="([^"]+)"/) || [])[1] || '').replace(/&amp;/g, '&'),
        doc: (tag.match(/data-manual-document="([^"]*)"/) || [])[1] || '',
        page: (tag.match(/data-manual-page="([^"]*)"/) || [])[1] || ''
      }));

      check(`${lang.toUpperCase()} ${slug}: HTTP 200, maintenance section, exact title and locale`,
        res.status === 200 && sec.length > 0 && sec.includes(`data-maintenance-locale="${locale}"`)
          && new RegExp(`<h2[^>]*>${title}</h2>`).test(sec)
          && (isDe ? sec.includes('id="wartung-und-passende-teile"') : sec.includes('id="onderhoud-onderdelen"')),
        `status=${res.status} section=${sec.length}`);

      const itemBlocksValid = prodItems.every((key) => {
        const dataItem = dataItemByKey.get(key);
        if (!dataItem) return false;
        const block = prodBlocks.get(key) || '';
        const blockParts = [...block.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
        const allowed = new Set((dataItem.parts || []).map((p) => p.part_number));
        if (blockParts.some((pn) => !allowed.has(pn))) return false;
        if (allowed.size === 0) return blockParts.length === 0;
        const snapshotDirect = (dataItem.parts || []).filter((p) => Number(p.offer_snapshot?.[market] || 0) > 0).length;
        if (snapshotDirect > 0 && blockParts.length === 0) return false;
        return blockParts.length >= 1 && blockParts.length <= 3;
      });
      check(`${lang.toUpperCase()} ${slug}: model compatibility and exact part identity match published data`,
        JSON.stringify(prodItems) === JSON.stringify(expItems)
          && new Set(prodParts).size === prodParts.length
          && prodParts.length > 0 && prodParts.every((pn) => dataPartNumbers.has(pn))
          && itemBlocksValid,
        `items=${prodItems.length}/${expItems.length} parts=${prodParts.length} dataParts=${dataPartNumbers.size} blocksOk=${itemBlocksValid}`);

      const primaryIntervals = (primarySec.match(/data-maintenance-interval="/g) || []).length;
      check(`${lang.toUpperCase()} ${slug}: primary section is compact (<=5 items, <=4 intervals, <=3 parts per item)`,
        prodItems.length <= 5 && primaryIntervals <= 4
          && [...prodBlocks.values()].every((block) => (block.match(/data-maintenance-part="/g) || []).length <= 3),
        `items=${prodItems.length} intervals=${primaryIntervals} parts=${primaryParts.length} totalParts=${prodParts.length}`);

      if (sec.includes('data-maintenance-more="true"')) {
        const extraParts = [...sec.split(/<details[^>]*data-maintenance-more="true"/)[1].matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
        const extraOk = extraParts.every((pn) => dataPartNumbers.has(pn))
          && /<summary[^>]*min-h-\[44px\]/.test(sec)
          && !/<details[^>]*data-maintenance-more="true"[^>]*\bopen\b/.test(sec);
        check(`${lang.toUpperCase()} ${slug}: extra proven data stays compact in a closed details block`, extraOk && extraParts.length > 0, `extraParts=${extraParts.length}`);
        if (!isDe) detailsModelsNl += 1;
      }

      check(`${lang.toUpperCase()} ${slug}: document and page evidence for every item, manual links point to official STIHL PDFs with page anchor`,
        expManuals.length > 0 && JSON.stringify(prodManuals) === JSON.stringify(expManuals)
          && prodManualHrefs.length >= prodItems.length
          && prodManualHrefs.every((m) => m.href.startsWith('https://ssc.stihl.com/') && m.href.includes(`#page=${m.page}`)
            && m.doc.length > 0 && m.page.length > 0),
        `manuals=${prodManuals.length}/${expManuals.length} anchors=${prodManualHrefs.length}`);

      check(`${lang.toUpperCase()} ${slug}: proven part links use the correct locale path`,
        prodParts.every((pn) => sec.includes(`href="${partPrefix}${pn}/"`)),
        `prefix=${partPrefix}`);

      // Direct buy buttons: only where the registry allows this market, with tag, 44px and no search fallback.
      const anchorRegex = /<a\s+href="([^"]+)"[^>]*rel="sponsored nofollow noopener"[^>]*>/g;
      const anchors = [...sec.matchAll(anchorRegex)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), tag: m[0] }));
      const normHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
      const anchorsOk = anchors.every(({ href, tag }) => {
        const host = normHost((href.match(/^https:\/\/([^/]+)\//) || [])[1] || '');
        const mp = normHost((tag.match(/data-marketplace="([^"]+)"/) || [])[1] || '');
        const expectedTag = host === 'amazon.nl' ? 'tag=srihldecoder2-21' : (host === 'amazon.de' ? 'tag=srihldecode00-21' : 'campid=');
        return marketHosts.includes(host) && mp === host
          && href.includes(expectedTag)
          && tag.includes('min-h-[44px]')
          && !tag.includes('data-offer-type="SEARCH')
          && !tag.includes('data-offer-type="EBAY_SEARCH');
      });
      const perPartButtons = [...sec.matchAll(/data-maintenance-part="(\d+)"[^>]*data-direct-offer="true"([\s\S]*?)(?=data-maintenance-part="|data-maintenance-item="|$)/g)].map((m) => m[0]);
      const directPartsWithButton = prodDirect.filter((pn) => perPartButtons.some((chunk) => chunk.startsWith(`data-maintenance-part="${pn}"`) && /rel="sponsored nofollow noopener"/.test(chunk)));
      const snapshotDirectForModel = dataItems.some((item) => (item.parts || []).some((p) => Number(p.offer_snapshot?.[market] || 0) > 0));
      check(`${lang.toUpperCase()} ${slug}: direct buttons come from proven registry offers, stay in market, keep affiliate tag and 44px`,
        anchorsOk
          && prodDirect.every((pn) => dataPartNumbers.has(pn))
          && directPartsWithButton.length === prodDirect.length
          && anchors.length >= prodDirect.length
          && (!snapshotDirectForModel || prodDirect.length > 0),
        `direct=${prodDirect.length} withButton=${directPartsWithButton.length} anchors=${anchors.length} ok=${anchorsOk} snapshotDirect=${snapshotDirectForModel}`);

      check(`${lang.toUpperCase()} ${slug}: no search fallback or shipping claim inside maintenance section`,
        !sec.includes('data-offer-group="search"') && !/data-offer-type="(?:SEARCH|EBAY_SEARCH)/.test(sec)
          && !/gratis verzending|kostenloser versand|free shipping/i.test(visibleText(sec)));

      if (isDe) {
        const text = visibleText(sec);
        const dutch = text.match(/\b(?:onderhoud\w*|luchtfilter|zaagketting|zaagblad|handleiding|bewezen|uitvoering|bedrijfsuren|snijmessen|maaikop|brandstof\w*|smeerpunt)\b/gi) || [];
        check(`DE ${slug}: maintenance section is fully German`, dutch.length === 0, `dutch=${dutch.join(',')}`);
        check(`DE ${slug}: no NL delivery or NL marketplace link in the section`, !/amazon\.nl|ebay\.nl/.test(sec));
      }
      const canonicalOk = /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\//.test(res.text);
      const manualsOk = res.text.includes('data-official-manuals-block="true"') && res.text.includes(isDe ? 'Offizielle STIHL-Handbücher' : 'Officiële STIHL-handleidingen');
      const outside = res.text.replace(sec, '');
      const existingAffiliate = outside.includes('rel="sponsored nofollow noopener"');
      check(`${lang.toUpperCase()} ${slug}: existing canonical, official manual block and existing affiliate buttons remain`,
        canonicalOk && manualsOk && existingAffiliate,
        `canonical=${canonicalOk} manuals=${manualsOk} existingAffiliate=${existingAffiliate}`);

      if (sec) {
        if (isDe) {
          deModelsVerified += 1;
          buttonsDe += anchors.length;
          if (anchors.length > 0) deModelsWithButtons += 1;
        } else {
          nlModelsVerified += 1;
          buttonsNl += anchors.length;
          if (anchors.length > 0) nlModelsWithButtons += 1;
        }
        prodParts.forEach((pn) => seenParts.add(pn));
        prodDirect.forEach((pn) => seenButtonParts.add(pn));
      }
      return { status: res.status, url, items: prodItems, parts: prodParts, direct_parts: prodDirect, buttons: anchors.length, manual_docs: prodManuals, section_bytes: sec.length, locale, has_details: sec.includes('data-maintenance-more="true"') };
    };

    const nlDetail = verifyPage({ slug, lang: 'nl', res: nl, section: nlSection, expected: expectedNl, url: nlUrl, modelData: data });
    const deDetail = verifyPage({ slug, lang: 'de', res: de, section: deSection, expected: expectedDe, url: deUrl, modelData: data });
    modelDetails.push({ slug, model_name: data.model_name, category: data.category_slug, nl: nlDetail, de: deDetail });
  }

  check('at least 30 models verified in both NL and DE', nlModelsVerified >= 30 && deModelsVerified >= 30, `nl=${nlModelsVerified} de=${deModelsVerified}`);
  check('at least 30 verified NL and DE model pages show direct maintenance buy buttons',
    nlModelsWithButtons >= 30 && deModelsWithButtons >= 30,
    `nl=${nlModelsWithButtons}/${nlModelsVerified} de=${deModelsWithButtons}/${deModelsVerified}`);
  check('proven parts with direct registry offers are visible with direct buttons on verified models',
    seenButtonParts.size >= 40,
    `visible=${seenButtonParts.size} snapshotPartsWithOffer=${maintenance.counts.parts_with_any_direct_offer}`);
  check('compact extra maintenance details are verified on NL models', detailsModelsNl >= 2, `modelsWithDetails=${detailsModelsNl}`);

  // Newly covered model with a resolved fuel filter (NL) and German section.
  for (const lang of ['nl', 'de']) {
    const slug = 'ms-881';
    const pathSlug = lang === 'de' ? '/de/kettingzagen/ms-881/' : '/kettingzagen/ms-881/';
    const res = await request(pathSlug);
    const sec = extractSection(res.text);
    check(`${lang.toUpperCase()} ms-881: new maintenance section with resolved fuel filter 00003503518 and direct button`,
      res.status === 200 && sec.includes('data-maintenance-part="00003503518"')
        && /data-maintenance-part="00003503518"[^>]*data-direct-offer="true"/.test(sec)
        && /data-maintenance-part="00003503518"[\s\S]*?rel="sponsored nofollow noopener"/.test(sec.slice(sec.indexOf('data-maintenance-part="00003503518"'))),
      `status=${res.status} part=${sec.includes('00003503518')}`);
  }
  // Newly covered chainsaw model with a variant-bound manual part (MS 400 C-M).
  {
    const res = await request('/kettingzagen/ms-400/');
    const sec = extractSection(res.text);
    check('NL ms-400: variant-bound maintenance part is marked variant-specific and reachable on the variant model page',
      res.status === 200 && sec.includes('data-maintenance-variant-scope="VARIANT"') && sec.includes('data-maintenance-part="11411201602"'),
      `status=${res.status}`);
  }
  // HT 135 approved chain type from official manual.
  {
    const res = await request('/kettingzagen/ht-135/');
    const sec = extractSection(res.text);
    check('NL ht-135: approved chain type 61PMM3 unlocks proven chain 36100020039 with manual page link',
      res.status === 200 && sec.includes('data-maintenance-item="chain"') && sec.includes('data-maintenance-part="36100020039"')
        && sec.includes('data-maintenance-manual-link="true"'),
      `status=${res.status} chain=${sec.includes('36100020039')}`);
  }
  // Compact extra details for a model with more proven parts than the primary part cap.
  {
    const slug = 'ms-271';
    const res = await request(`/kettingzagen/${slug}/`);
    const sec = extractSection(res.text);
    const expected = extractSection(renderModelPageHtml(bySlug[slug], db));
    const extraKey = (sec.match(/data-maintenance-extra-parts="([^"]+)"/) || [])[1] || '';
    const extraHtml = sec.split(/<details[^>]*data-maintenance-more="true"/)[1] || '';
    const extraPartNumbers = [...extraHtml.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
    const extraAnchors = [...extraHtml.matchAll(/<a\s+href="([^"]+)"[^>]*rel="sponsored nofollow noopener"[^>]*>/g)].map((m) => ({ href: m[1], tag: m[0] }));
    check('NL ms-271: extra proven parts are present inside a closed 44px details block (OEM links, any direct buttons market-valid)',
      res.status === 200 && sec.includes('data-maintenance-more="true"')
        && Boolean(extraKey) && extraPartNumbers.length > 0
        && extraPartNumbers.every((pn) => /^\d+$/.test(pn))
        && extraAnchors.every(({ href, tag }) => /^https:\/\/(amazon\.nl|ebay\.nl)\//.test(href) && /(?:[?&]tag=|campid=)/.test(href) && tag.includes('min-h-[44px]'))
        && /<summary[^>]*min-h-\[44px\]/.test(sec)
        && !/<details[^>]*data-maintenance-more="true"[^>]*\bopen\b/.test(sec),
      `status=${res.status} more=${sec.includes('data-maintenance-more="true"')} extraKey=${extraKey} extraParts=${extraPartNumbers.join(',')} extraButtons=${extraAnchors.length} expectedParts=${(expected.match(/data-maintenance-part="/g) || []).length}`);
    modelDetails.push({ slug, model_name: 'MS 271', nl_only: true, nl: { status: res.status, details: sec.includes('data-maintenance-more="true"'), part_count: (sec.match(/data-maintenance-part="/g) || []).length, buttons: (sec.match(/rel="sponsored nofollow noopener"/g) || []).length } });
  }
  // NL-only HTA 135: single proven guide-bar item remains compact without extra details.
  {
    const slug = 'hta-135';
    const res = await request(`/kettingzagen/${slug}/`);
    const sec = extractSection(res.text);
    check('NL hta-135: guide-bar maintenance section shows proven parts and direct buttons',
      res.status === 200 && sec.includes('data-maintenance-item="guide_bar"')
        && sec.includes('data-maintenance-part="30050003905"') && sec.includes('data-maintenance-part="30050007405"')
        && /rel="sponsored nofollow noopener"/.test(sec),
      `status=${res.status} parts=${(sec.match(/data-maintenance-part="/g) || []).length}`);
    modelDetails.push({ slug, model_name: 'HTA 135', nl_only: true, nl: { status: res.status, details: sec.includes('data-maintenance-more="true"'), part_count: (sec.match(/data-maintenance-part="/g) || []).length, buttons: (sec.match(/rel="sponsored nofollow noopener"/g) || []).length } });
  }
  // Priority NL-only evaluation model FS 131.
  {
    const slug = 'fs-131';
    const model = bySlug[slug];
    const res = await request('/bosmaaiers/fs-131/');
    const sec = extractSection(res.text);
    const expected = extractSection(renderModelPageHtml(model, db));
    const parts = [...sec.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
    const expParts = [...expected.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
    const fsData = maintenance.models['fs-131'];
    const fsAllowed = new Set((fsData?.items || []).flatMap((i) => (i.parts || []).map((p) => p.part_number)));
    check('NL fs-131 priority model: section, mowing heads, proven parts, manual pages and direct buttons',
      res.status === 200 && sec.length > 0
        && new Set(parts).size === parts.length && parts.every((pn) => fsAllowed.has(pn))
        && parts.includes('41801410300') && parts.includes('40027102169') && parts.includes('40028202302')
        && sec.includes('data-maintenance-manual-link="true"')
        && /rel="sponsored nofollow noopener"/.test(sec)
        && res.text.includes('data-official-manuals-block="true"') && /<link rel="canonical"/.test(res.text),
      `status=${res.status} parts=${parts.join(',')}`);
    modelDetails.push({ slug, model_name: 'FS 131', nl_only: true, nl: { status: res.status, items: [...sec.matchAll(/data-maintenance-item="([^"]+)"/g)].map((m) => m[1]), parts, expected_parts: expParts.length, buttons: (sec.match(/rel="sponsored nofollow noopener"/g) || []).length } });
  }
  // Priority legacy model 044: only a scanned PDF, so no fabricated maintenance section.
  {
    const page044 = db.models.find((m) => String(m.slug).toLowerCase() === '044');
    const path044 = page044 ? `/kettingzagen/${page044.slug}/` : '/kettingzagen/044/';
    const res = await request(path044);
    const sec = extractSection(res.text);
    check('NL 044 priority model has no fabricated maintenance section (NEEDS_EVIDENCE)', res.status === 200 && !sec && !res.text.includes('data-maintenance-parts-section'), `status=${res.status} section=${sec.length}`);
    check('044 is recorded as NEEDS_EVIDENCE / NO_TEXT_MAINTENANCE_SECTION in published audit',
      maintenance.skipped_models.some((s) => s.slug === '044' && s.reason === 'NO_TEXT_MAINTENANCE_SECTION'));
  }

  // Machine passport / garage API payloads.
  {
    const apiNl = await request('/api/passport/model-intelligence?slug=ms-170&market=NL');
    const jsonNl = JSON.parse(apiNl.text || '{}');
    check('passport API NL ms-170 exposes maintenance data, manual pages and direct offers',
      apiNl.status === 200 && jsonNl.success && jsonNl.maintenance?.available === true
        && jsonNl.maintenance.title === 'Onderhoud en passende onderdelen'
        && jsonNl.maintenance.items?.length > 0
        && jsonNl.maintenance.items.every((i) => i.manual?.page_url && i.manual?.document_id)
        && jsonNl.maintenance.items.some((i) => i.parts.some((p) => p.offers.length > 0 && /amazon\.nl|ebay\.nl/.test(p.offers[0].url)))
        && jsonNl.maintenance.notes?.model?.includes('bevestigt geen individueel bouwjaar, serienummer of eigendom')
        && jsonNl.maintenance.model_href === '/kettingzagen/ms-170/',
      `status=${apiNl.status} available=${jsonNl.maintenance?.available} href=${jsonNl.maintenance?.model_href}`);
    const apiDe = await request('/api/passport/model-intelligence?slug=ms-230&market=DE');
    const jsonDe = JSON.parse(apiDe.text || '{}');
    check('passport API DE ms-230 exposes German maintenance data with DE-market offers only and DE model link',
      apiDe.status === 200 && jsonDe.maintenance?.available === true
        && jsonDe.maintenance.title === 'Wartung und passende Teile'
        && jsonDe.maintenance.model_href === '/de/kettingzagen/ms-230/'
        && jsonDe.maintenance.items?.some((i) => i.parts.some((p) => p.offers.some((o) => /amazon\.de|ebay\.de/.test(o.marketplace || o.url))))
        && jsonDe.maintenance.items.every((i) => i.parts.every((p) => p.offers.every((o) => !/amazon\.nl|ebay\.nl/.test(o.marketplace || o.url)))),
      `status=${apiDe.status} href=${jsonDe.maintenance?.model_href}`);
    const apiNew = await request('/api/passport/model-intelligence?slug=ms-881&market=NL');
    const jsonNew = JSON.parse(apiNew.text || '{}');
    check('passport API NL ms-881 (newly covered) exposes resolved fuel filter with direct offer',
      apiNew.status === 200 && jsonNew.maintenance?.available === true
        && jsonNew.maintenance.items?.some((i) => i.key === 'fuel_filter' && i.parts?.some((p) => p.part_number === '00003503518')),
      `status=${apiNew.status}`);
    const apiHs = await request('/api/passport/model-intelligence?slug=hs-82-r&market=NL');
    const jsonHs = JSON.parse(apiHs.text || '{}');
    check('passport API hs-82-r without variant stays safe: only model-wide items and explicit uncertainty',
      apiHs.status === 200 && jsonHs.maintenance?.available === true
        && jsonHs.maintenance.variant_key === 'r'
        && jsonHs.maintenance.has_variant_scoped_data === true
        && jsonHs.maintenance.items?.every((i) => i.variant_scope !== 'VARIANT')
        && jsonHs.maintenance.items?.some((i) => i.key === 'lubrication')
        && jsonHs.maintenance.notes?.variantUnknown?.length > 0,
      `variant_key=${jsonHs.maintenance?.variant_key} items=${(jsonHs.maintenance?.items || []).map((i) => i.key).join(',')}`);
    const apiHsVariant = await request('/api/passport/model-intelligence?slug=hs-82-r&market=NL&variant=R');
    const jsonHsVariant = JSON.parse(apiHsVariant.text || '{}');
    check('passport API hs-82-r with confirmed variant exposes variant-scoped items and model-wide items',
      apiHsVariant.status === 200 && jsonHsVariant.maintenance?.available === true
        && jsonHsVariant.maintenance.variant_key === 'r'
        && jsonHsVariant.maintenance.items?.some((i) => i.variant_scope === 'VARIANT' && i.key === 'spark_plug')
        && jsonHsVariant.maintenance.items?.some((i) => i.variant_scope === 'VARIANT' && i.key === 'cutting_blade')
        && jsonHsVariant.maintenance.items?.some((i) => i.key === 'lubrication' && i.variant_scope === 'MODEL_WIDE'),
      `items=${(jsonHsVariant.maintenance?.items || []).map((i) => i.key + ':' + i.variant_scope).join(',')}`);
    const apiHsUnconfirmed = await request('/api/passport/model-intelligence?slug=hs-82-r&market=NL&variant=R&variant_unconfirmed=1');
    const jsonHsUnconfirmed = JSON.parse(apiHsUnconfirmed.text || '{}');
    check('passport API hs-82-r with unconfirmed variant hides variant-scoped items',
      apiHsUnconfirmed.status === 200 && jsonHsUnconfirmed.maintenance?.available === true
        && jsonHsUnconfirmed.maintenance.items?.every((i) => i.variant_scope !== 'VARIANT')
        && jsonHsUnconfirmed.maintenance.items?.some((i) => i.key === 'lubrication'),
      `items=${(jsonHsUnconfirmed.maintenance?.items || []).map((i) => i.key + ':' + i.variant_scope).join(',')}`);
    const api044 = await request('/api/passport/model-intelligence?slug=044&market=NL');
    const json044 = JSON.parse(api044.text || '{}');
    check('passport API 044 reports unavailable maintenance data (no invented content)', api044.status === 200 && json044.maintenance?.available === false);
  }

  // Existing passport hubs and SEO pages.
  const passports = await request('/stihl-paspoort/');
  const dePassports = await request('/de/maschinenpass/');
  check('machine passport hubs NL/DE remain HTTP 200 with canonical', passports.status === 200 && dePassports.status === 200
    && passports.text.includes('rel="canonical" href="https://www.stihldecoder.nl/stihl-paspoort/"')
    && dePassports.text.includes('rel="canonical" href="https://www.stihldecoder.nl/de/maschinenpass/"'));
  const sampleNl = await request('/kettingzagen/ms-230/');
  check('existing NL model page SEO title and canonical remain', sampleNl.status === 200 && /<title>[^<]*MS 230/i.test(sampleNl.text) && /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\//.test(sampleNl.text));

  // Mobile browser checks (no affiliate clicks; external requests observed only).
  let browser = null;
  let browserSkipReason = null;
  const live = {};
  try {
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    browserSkipReason = String(err?.message || err).slice(0, 300);
    console.log(`BROWSER_SKIP ${browserSkipReason}`);
  }
  if (browser) {
    try {
      const mobileSpecs = [
        { key: 'nl_ms881_390', url: '/kettingzagen/ms-881/', width: 390, height: 844, locale: 'nl-NL', title: 'Onderhoud en passende onderdelen' },
        { key: 'nl_ms271_390', url: '/kettingzagen/ms-271/', width: 390, height: 844, locale: 'nl-NL', title: 'Onderhoud en passende onderdelen', details: true },
        { key: 'nl_fs131_390', url: '/bosmaaiers/fs-131/', width: 390, height: 844, locale: 'nl-NL', title: 'Onderhoud en passende onderdelen' },
        { key: 'de_ms881_390', url: '/de/kettingzagen/ms-881/', width: 390, height: 844, locale: 'de-DE', title: 'Wartung und passende Teile' },
        { key: 'de_br600_390', url: '/de/bladblazers/br-600/', width: 390, height: 844, locale: 'de-DE', title: 'Wartung und passende Teile' },
        { key: 'de_hs82r_360', url: '/de/heggenscharen/hs-82-r/', width: 360, height: 780, locale: 'de-DE', title: 'Wartung und passende Teile' }
      ];
      for (const spec of mobileSpecs) {
        const ctx = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, locale: spec.locale });
        const page = await ctx.newPage();
        const errors = [];
        const external = [];
        page.on('pageerror', (err) => errors.push(err.message));
        page.on('request', (req) => {
          const u = req.url();
          if (/amazon\.|ebay\./.test(u)) external.push(u);
        });
        const resp = await page.goto(`${BASE}${spec.url}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('[data-maintenance-parts-section="true"]', { timeout: 15000 }).catch(() => {});
        const info = await page.evaluate(() => {
          const section = document.querySelector('[data-maintenance-parts-section="true"]');
          section?.scrollIntoView({ block: 'start' });
          const buttons = [...(section?.querySelectorAll('a[rel*="sponsored"]') || [])];
          const heights = buttons.map((a) => Math.round(a.getBoundingClientRect().height));
          const rect = section?.getBoundingClientRect();
          const heading = section?.querySelector('h2')?.textContent?.trim() || '';
          const details = section?.querySelector('details[data-maintenance-more="true"]');
          const summary = details?.querySelector('summary');
          return {
            heading,
            items: section?.querySelectorAll('[data-maintenance-item]').length || 0,
            parts: section?.querySelectorAll('[data-maintenance-part]').length || 0,
            buttons: buttons.length,
            minButtonHeight: heights.length ? Math.min(...heights) : 0,
            sectionWidth: rect ? Math.round(rect.width) : 0,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            hasDetails: Boolean(details),
            detailsOpen: Boolean(details?.open),
            summaryHeight: summary ? Math.round(summary.getBoundingClientRect().height) : 0,
            allTagged: buttons.every((a) => {
              const href = a.getAttribute('href') || '';
              const mp = a.getAttribute('data-marketplace') || '';
              return /(?:[?&]tag=|campid=)/.test(href) && href.includes(mp);
            }),
            officialManualsStillThere: Boolean(document.querySelector('[data-official-manuals-block="true"]'))
          };
        });
        if (spec.details) {
          await page.evaluate(() => {
            const details = document.querySelector('[data-maintenance-parts-section="true"] details[data-maintenance-more="true"]');
            details?.scrollIntoView({ block: 'center' });
          });
          await page.locator('[data-maintenance-parts-section="true"] details[data-maintenance-more="true"] summary').click();
          const opened = await page.evaluate(() => {
            const details = document.querySelector('[data-maintenance-parts-section="true"] details[data-maintenance-more="true"]');
            const buttons = [...(details?.querySelectorAll('a[rel*="sponsored"]') || [])];
            const heights = buttons.map((a) => Math.round(a.getBoundingClientRect().height));
            return {
              open: Boolean(details?.open),
              extraParts: details?.querySelectorAll('[data-maintenance-extra-parts] [data-maintenance-part]').length || 0,
              extraDirectButtons: buttons.length,
              minExtraButtonHeight: heights.length ? Math.min(...heights) : 0,
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              allTagged: buttons.every((a) => {
                const href = a.getAttribute('href') || '';
                const mp = a.getAttribute('data-marketplace') || '';
                return /(?:[?&]tag=|campid=)/.test(href) && href.includes(mp);
              })
            };
          });
          info.detailsOpened = opened;
          await page.screenshot({ path: path.join(OUT_DIR, `mobile-${spec.key}.png`), fullPage: false });
          const detailsOk = !info.hasDetails || (
            info.summaryHeight >= 44 && !info.detailsOpen
            && opened.open && opened.extraParts > 0
            && (opened.extraDirectButtons === 0 || opened.minExtraButtonHeight >= 44)
            && opened.overflow <= 2 && opened.allTagged
          );
          const ok = resp.status() === 200 && info.heading === spec.title && info.items > 0 && info.parts > 0
            && info.buttons > 0 && info.minButtonHeight >= 44 && info.overflow <= 2
            && info.sectionWidth > 0 && info.sectionWidth <= spec.width && info.allTagged && info.officialManualsStillThere
            && errors.length === 0 && external.length === 0 && detailsOk;
          check(`mobile ${spec.width}px ${spec.url} maintenance section usable (44px buttons, compact details, no overflow, no affiliate requests)`, ok, JSON.stringify({ ...info, status: resp.status(), errors, external }));
          live[spec.key] = { ...info, status: resp.status(), errors, external };
        } else {
          await page.screenshot({ path: path.join(OUT_DIR, `mobile-${spec.key}.png`), fullPage: false });
          const ok = resp.status() === 200 && info.heading === spec.title && info.items > 0 && info.parts > 0
            && info.buttons > 0 && info.minButtonHeight >= 44 && info.overflow <= 2
            && info.sectionWidth > 0 && info.sectionWidth <= spec.width && info.allTagged && info.officialManualsStillThere
            && errors.length === 0 && external.length === 0;
          check(`mobile ${spec.width}px ${spec.url} maintenance section usable (44px buttons, no overflow, no affiliate requests)`, ok, JSON.stringify({ ...info, status: resp.status(), errors, external }));
          live[spec.key] = { ...info, status: resp.status(), errors, external };
        }
        await ctx.close();
        await new Promise((r) => setTimeout(r, 150));
      }

      // Machine garage detail (NL) with local-only seeded dossier MS 261 C-M.
      const seedNl = [{
        schema_version: 2,
        dossier_id: 'dos_handleidingen4_ms261cm',
        id: 'dos_handleidingen4_ms261cm',
        created_at: '2025-02-01T10:00:00.000Z',
        updated_at: '2026-12-25T10:00:00.000Z',
        identity: { model_slug: 'ms-261-c-m', model_name: 'MS 261 C-M', category: 'Kettingzagen', variant: 'C-M', identity_status: 'EXACT_MODEL_IDENTIFIED', identity_source: 'MODEL_PAGE_SELECTION' },
        machine: { serial_number: null, serial_status: 'SERIAL_UNVERIFIED', owner_declared_year: null, nickname: 'Onderhoud check', photos: [] },
        maintenance: { last_service_date: null, events: [], reminders: [], notes: [] },
        repairs: []
      }];
      {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'nl-NL' });
        await ctx.addInitScript((data) => {
          localStorage.setItem('stihl_cookie_consent', 'denied');
          localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
        }, seedNl);
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        const resp = await page.goto(`${BASE}/stihl-paspoort/#dossier=dos_handleidingen4_ms261cm`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('[data-maintenance-commerce="passport"]', { timeout: 20000 }).catch(() => {});
        const info = await page.evaluate(() => {
          const section = document.querySelector('[data-maintenance-commerce="passport"]');
          section?.scrollIntoView({ block: 'start' });
          const text = section?.innerText || '';
          const buttons = [...(section?.querySelectorAll('a[rel*="sponsored"]') || [])];
          const heights = buttons.map((a) => Math.round(a.getBoundingClientRect().height));
          const link = [...(section?.querySelectorAll('a') || [])].find((a) => /\/kettingzagen\/ms-261-c-m\/#onderhoud-onderdelen$/.test(a.getAttribute('href') || ''));
          return {
            present: Boolean(section),
            locale: section?.getAttribute('data-maintenance-locale') || null,
            heading: section?.querySelector('h5')?.textContent?.trim() || '',
            items: section?.querySelectorAll('[data-maintenance-item]').length || 0,
            parts: section?.querySelectorAll('[data-maintenance-part]').length || 0,
            buttons: buttons.length,
            minButtonHeight: heights.length ? Math.min(...heights) : 0,
            hasModelScopeNote: /bevestigt geen individueel bouwjaar, serienummer of eigendom/i.test(text),
            hasUncertainty: Boolean(section?.querySelector('[data-maintenance-uncertainty="true"]')),
            modelLink: link?.getAttribute('href') || null,
            overflow: document.documentElement.scrollWidth - window.innerWidth
          };
        });
        await page.screenshot({ path: path.join(OUT_DIR, 'mobile-garage-nl-ms261cm-390.png'), fullPage: false });
        const ok = resp.status() === 200 && info.present && info.locale === 'nl' && info.heading === 'Onderhoud en passende onderdelen'
          && info.items > 0 && info.parts > 0 && info.minButtonHeight >= 44 && info.hasModelScopeNote && info.hasUncertainty
          && info.modelLink === '/kettingzagen/ms-261-c-m/#onderhoud-onderdelen'
          && info.overflow <= 2 && errors.length === 0;
        check('mobile machine garage NL 390 shows maintenance section with model link, scope note and 44px buttons', ok, JSON.stringify({ ...info, status: resp.status(), errors }));
        live.garage_nl = { ...info, status: resp.status(), errors };
        await ctx.close();
      }
      // Machine garage detail (DE) with seeded dossier MS 230.
      const seedDe = [{ ...seedNl[0], dossier_id: 'dos_handleidingen4_ms230', id: 'dos_handleidingen4_ms230', identity: { model_slug: 'ms-230', model_name: 'MS 230', category: 'Kettensägen', variant: 'C', identity_status: 'EXACT_MODEL_IDENTIFIED', identity_source: 'MODEL_PAGE_SELECTION' }, machine: { ...seedNl[0].machine, nickname: 'Wartung prüfen' } }];
      {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE' });
        await ctx.addInitScript((data) => {
          localStorage.setItem('stihl_cookie_consent', 'denied');
          localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
        }, seedDe);
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        const resp = await page.goto(`${BASE}/de/maschinenpass/#dossier=dos_handleidingen4_ms230`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('[data-maintenance-commerce="passport"]', { timeout: 20000 }).catch(() => {});
        const info = await page.evaluate(() => {
          const section = document.querySelector('[data-maintenance-commerce="passport"]');
          const text = section?.innerText || '';
          const buttons = [...(section?.querySelectorAll('a[rel*="sponsored"]') || [])];
          const heights = buttons.map((a) => Math.round(a.getBoundingClientRect().height));
          return {
            present: Boolean(section),
            locale: section?.getAttribute('data-maintenance-locale') || null,
            heading: section?.querySelector('h5')?.textContent?.trim() || '',
            items: section?.querySelectorAll('[data-maintenance-item]').length || 0,
            parts: section?.querySelectorAll('[data-maintenance-part]').length || 0,
            buttons: buttons.length,
            minButtonHeight: heights.length ? Math.min(...heights) : 0,
            hasModelScopeNote: /kein individuelles Baujahr, keine Seriennummer und kein Eigentum/i.test(text),
            dutchWords: text.match(/\b(?:onderhoud\w*|luchtfilter|handleiding|bewezen|uitvoering)\b/gi) || [],
            overflow: document.documentElement.scrollWidth - window.innerWidth
          };
        });
        await page.screenshot({ path: path.join(OUT_DIR, 'mobile-garage-de-ms230-390.png'), fullPage: false });
        const ok = resp.status() === 200 && info.present && info.locale === 'de' && info.heading === 'Wartung und passende Teile'
          && info.items > 0 && info.parts > 0 && info.minButtonHeight >= 44 && info.hasModelScopeNote
          && info.dutchWords.length === 0 && info.overflow <= 2 && errors.length === 0;
        check('mobile machine garage DE 390 shows German maintenance section with scope note and 44px buttons', ok, JSON.stringify({ ...info, status: resp.status(), errors }));
        live.garage_de = { ...info, status: resp.status(), errors };
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  }

  const failed = results.filter((r) => !r.passed);
  const summary = {
    schema: 'handleidingen-4-production-verification-v1',
    generated_at: new Date().toISOString(),
    base_url: BASE,
    expected_commit: EXPECTED_COMMIT || null,
    version,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    browser_checks_skipped: browserSkipReason,
    models_verified_nl: nlModelsVerified,
    models_verified_de: deModelsVerified,
    models: modelDetails,
    visible_proven_parts: seenParts.size,
    visible_direct_parts: seenButtonParts.size,
    buttons_nl: buttonsNl,
    buttons_de: buttonsDe,
    affiliate_baseline: baseline ? { active_offers_total: baseline.active_offers_total, unique_parts_count: baseline.unique_parts_count, production_commit: baseline.production_commit } : null,
    affiliate_after: { active_offers_total: activeTotal, unique_parts_count: uniqueParts },
    live_browser: live,
    results
  };
  fs.writeFileSync(path.join(OUT_DIR, 'production_validation.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`SUMMARY ${results.length - failed.length}/${results.length} passed; failed=${failed.length}; models NL=${nlModelsVerified} DE=${deModelsVerified}; buttons NL=${buttonsNl} DE=${buttonsDe}`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error('VALIDATION_ERROR', err?.stack || err);
  process.exit(2);
});
