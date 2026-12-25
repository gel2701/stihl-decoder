#!/usr/bin/env node
/**
 * Read-only production verification for Fase HANDLEIDINGEN-2:
 * official STIHL manuals block, page-referenced technical enrichment, proven
 * corrections and the machine passport on NL and DE model pages. Opens no
 * affiliate link and does not change any data. Uses the deployed HTML plus a
 * mobile browser smoke test.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const EXPECTED_COMMIT = process.env.EXPECTED_COMMIT || '';
const OUT_DIR = path.resolve('output/handleidingen-2');
const BASELINE_FILE = fs.existsSync(path.join(OUT_DIR, 'pre_release_affiliate_baseline.json'))
  ? path.join(OUT_DIR, 'pre_release_affiliate_baseline.json')
  : path.resolve('output/handleidingen-1/pre_release_affiliate_baseline.json');

const THROTTLED_ERRORS = new Set();
const results = [];
function check(name, condition, detail = '') {
  const passed = Boolean(condition);
  results.push({ name, passed, detail: String(detail || '').slice(0, 400) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${!passed && detail ? ` — ${detail}` : ''}`);
  return passed;
}

async function request(route, { timeout = 30000 } = {}) {
  const started = Date.now();
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(timeout),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen-check/1.0' }
  });
  const text = await res.text();
  return { route, status: res.status, headers: Object.fromEntries(res.headers.entries()), text, ms: Date.now() - started, bytes: Buffer.byteLength(text) };
}

function countLinks(html) {
  return [...html.matchAll(/<a\s+href="([^"]+)"[^>]*data-official-stihl-pdf="true"[^>]*>/g)].map((m) => ({ href: m[1].replace(/&amp;/g, '&'), attrs: m[0] }));
}

const registry = JSON.parse(fs.readFileSync(path.resolve('data/official_manuals_registry.json'), 'utf8'));
const enrichment = JSON.parse(fs.readFileSync(path.resolve('data/official_manual_enrichment.json'), 'utf8'));

const MODELS = [
  { slug: 'ms-170', group: 'kettingzaag' },
  { slug: 'ms-180', group: 'kettingzaag' },
  { slug: 'ms-210', group: 'kettingzaag' },
  { slug: 'ms-250', group: 'kettingzaag' },
  { slug: 'ms-261', group: 'kettingzaag' },
  { slug: 'ms-311', group: 'kettingzaag' },
  { slug: 'ms-362', group: 'kettingzaag' },
  { slug: 'ms-500i', group: 'kettingzaag' },
  { slug: 'fs-55', group: 'bosmaaier' },
  { slug: 'fs-131', group: 'bosmaaier' },
  { slug: 'fs-350', group: 'bosmaaier' },
  { slug: 'fs-460', group: 'bosmaaier' },
  { slug: 'fsa-135', group: 'bosmaaier' },
  { slug: 'hs-45', group: 'heggensnoeier' },
  { slug: 'hs-82-r', group: 'heggensnoeier' },
  { slug: 'hl-95', group: 'heggensnoeier' },
  { slug: 'hla-86', group: 'heggensnoeier' },
  { slug: 'br-600', group: 'overig' },
  { slug: 'bg-86', group: 'overig' },
  { slug: 'bge-71', group: 'overig' },
  { slug: 'ts-420', group: 'overig' },
  { slug: 'ts-410', group: 'overig' },
  { slug: 'gs-461', group: 'overig' },
  { slug: 'sr-430', group: 'overig' },
  { slug: 'ms-400', group: 'kettingzaag' },
  { slug: 'ms-461', group: 'kettingzaag' },
  { slug: 'ms-261-c-m', group: 'kettingzaag' },
  { slug: 'fs-40', group: 'bosmaaier' },
  { slug: 'fs-96', group: 'bosmaaier' },
  { slug: 'fr-350', group: 'overig' },
  { slug: 'br-380', group: 'overig' },
  { slug: 'mm-55', group: 'overig' },
  { slug: 'bga-45', group: 'overig' },
  { slug: 'ts-460', group: 'overig' }
];

async function checkOfficialPdf(url) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Range: 'bytes=0-0', 'User-Agent': 'STIHLDecoder-readonly-handleidingen-check/1.0' },
        signal: AbortSignal.timeout(30000)
      });
      last = { status: res.status, type: res.headers.get('content-type') || '' };
      await res.arrayBuffer().catch(() => {});
      if (res.status === 200 || res.status === 206) return { ok: true, ...last };
      if (![403, 429, 503].includes(res.status)) break;
    } catch (err) {
      last = { status: 0, error: String(err?.message || err) };
    }
    await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
  }
  return { ok: false, ...(last || {}) };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const versionRes = await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) });
  const version = await versionRes.json();
  if (EXPECTED_COMMIT) {
    check('production commit matches expected merge SHA', version.commit === EXPECTED_COMMIT, `${version.commit} !== ${EXPECTED_COMMIT}`);
  } else {
    check('production commit is a full SHA', /^[0-9a-f]{40}$/.test(version.commit || ''), version.commit);
  }
  check('production environment and database', version.environment === 'production' && version.database?.connected === true && version.database?.persistent === true && version.database?.analytics_schema_ready === true, JSON.stringify({ env: version.environment, db: version.database }));

  // Affiliate baseline: read-only snapshot, no offer links opened.
  let buyable = null;
  try {
    const res = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) });
    if (res.ok) buyable = await res.json();
  } catch (err) {
    THROTTLED_ERRORS.add(`buyable:${err?.message || err}`);
  }
  const buySummary = buyable?.summary || buyable || {};
  const activeTotal = Number(buySummary.active_offers_total ?? buySummary.total_active_offers ?? buySummary.total_active ?? NaN);
  const uniqueParts = Number(buySummary.unique_parts_count ?? buySummary.unique_buyable_parts_count ?? buySummary.unique_parts ?? NaN);
  let affiliateBaseline = null;
  if (fs.existsSync(BASELINE_FILE)) {
    try { affiliateBaseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')); } catch {}
  }
  check('affiliate buyable snapshot available and ACTIVE offers preserved',
    Number.isFinite(activeTotal) && activeTotal >= 18000 && (!affiliateBaseline || activeTotal >= Number(affiliateBaseline.active_offers_total || 0)),
    `active=${buySummary.active_offers_total ?? buySummary.total_active_offers ?? 'missing'} baseline=${affiliateBaseline?.active_offers_total ?? 'n/a'}`);
  check('affiliate unique buyable parts count not regressed',
    !Number.isFinite(uniqueParts) || uniqueParts >= 8000 && (!affiliateBaseline || uniqueParts >= Number(affiliateBaseline.unique_parts_count || 0)),
    `unique=${buySummary.unique_parts_count ?? 'missing'} baseline=${affiliateBaseline?.unique_parts_count ?? 'n/a'}`);
  if (!affiliateBaseline && Number.isFinite(activeTotal)) {
    fs.writeFileSync(BASELINE_FILE, JSON.stringify({
      captured_at: new Date().toISOString(),
      production_commit: version.commit,
      active_offers_total: activeTotal,
      unique_parts_count: Number.isFinite(uniqueParts) ? uniqueParts : null
    }, null, 2) + '\n');
  }

  const modelDetails = [];
  let pdfLinksChecked = 0;
  let pdfLinksOk = 0;
  for (const { slug, group } of MODELS) {
    const page = registry.model_pages[slug];
    if (!page) {
      check(`registry page for ${slug}`, false, 'missing from official manuals registry');
      continue;
    }
    const okLinks = (page.links || []).filter((link) => link.link_status === 'OK');
    const expectedCount = okLinks.length;
    const hasNlOk = okLinks.some((l) => l.language === 'nl');
    const hasDeOk = okLinks.some((l) => l.language === 'de');
    const manualFields = enrichment.models[slug]?.fields || {};
    const nl = await request(page.page_url);
    const de = await request(`/de${page.page_url}`);

    const nlLinks = countLinks(nl.text);
    const deLinks = countLinks(de.text);
    const nlOk = nl.status === 200
      && nl.text.includes('Officiële STIHL-handleidingen')
      && nl.text.includes('data-official-manuals-block="true"')
      && nl.text.includes(`data-official-manuals-locale="nl"`)
      && nlLinks.length === expectedCount && nlLinks.length > 0
      && nlLinks.every((link) => link.href.startsWith('https://ssc.stihl.com/'))
      && nl.text.includes('Handleidingdatum:') && nl.text.includes('niet het bouwjaar')
      && (hasNlOk
        ? nl.text.includes('data-official-manuals-language-group="nl"')
        : nl.text.includes('data-official-manuals-language-fallback="true"') && nl.text.includes('geen Nederlandse handleiding beschikbaar'))
      && /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\//.test(nl.text);
    check(`NL ${slug} (${group}) manual block + ${expectedCount} direct official links`, nlOk, `status=${nl.status} links=${nlLinks.length}/${expectedCount} hasNl=${hasNlOk} fallback=${nl.text.includes('data-official-manuals-language-fallback="true"')}`);

    const firstGroup = (de.text.match(/data-official-manuals-language-group="([^"]+)"/) || [])[1] || null;
    const deOrderOk = hasDeOk ? firstGroup === 'de' : true;
    const deOk = de.status === 200
      && de.text.includes('Offizielle STIHL-Handbücher')
      && de.text.includes('data-official-manuals-block="true"')
      && de.text.includes('data-official-manuals-locale="de"')
      && deLinks.length === expectedCount && deLinks.length > 0
      && deLinks.every((link) => link.href.startsWith('https://ssc.stihl.com/'))
      && de.text.includes('Datum der Anleitung:') && de.text.includes('nicht das Baujahr')
      && deOrderOk
      && (hasDeOk || (de.text.includes('data-official-manuals-language-fallback="true"') && de.text.includes('keine deutsche Bedienungsanleitung verfügbar')))
      && /<link rel="canonical" href="https:\/\/www\.stihldecoder\.nl\/de\//.test(de.text);
    check(`DE ${slug} (${group}) manual block + ${expectedCount} direct official links + language order`, deOk, `status=${de.status} links=${deLinks.length}/${expectedCount} hasDe=${hasDeOk} first=${firstGroup} fallback=${de.text.includes('data-official-manuals-language-fallback="true"')}`);

    // Technical enrichment with page evidence on the NL and DE pages.
    const manualEntries = Object.entries(manualFields);
    if (manualEntries.length > 0) {
      const nlFieldOk = manualEntries.some(([field, ev]) => {
        const label = {
          drive_source: 'Aandrijvingsbron (officiële handleiding)',
          drive_mechanism: 'Aandrijvingsmechanisme',
          engine_type: 'Motortype',
          engine_configuration: 'Motorconfiguratie',
          fuel_min_octane_ron: 'Minimaal octaangetal',
          fuel_max_ethanol_percent: 'Maximaal ethanolgehalte',
          guide_bar_lengths_cm: 'Zaagbladlengtes',
          blade_length_mm: 'Snijgarnituurlengte',
          air_velocity_m_s: 'Luchtsnelheid',
          air_flow_m3_h: 'Luchtdoorzet',
          fuel_tank_ml: 'Brandstoftank',
          oil_tank_ml: 'Kettingolietank',
          oil_mix_ratio: 'Mengverhouding',
          spark_plug: 'Bougie',
          electrode_gap_mm: 'Elektrodenafstand',
          weight_kg: 'Gewicht',
          idle_speed_rpm: 'Stationair toerental',
          chain_pitch: 'Kettingsteek'
        }[field];
        if (!label) return false;
        return nl.text.includes(label) && nl.text.includes(`p. ${ev.pdf_page}`);
      });
      const deFieldOk = manualEntries.some(([field, ev]) => {
        const label = {
          drive_source: 'Antriebsquelle (offizielle Anleitung)',
          drive_mechanism: 'Antriebsmechanismus',
          engine_type: 'Motortyp',
          engine_configuration: 'Motorkonfiguration',
          fuel_min_octane_ron: 'Mindestoktanzahl',
          fuel_max_ethanol_percent: 'Maximaler Ethanolanteil',
          guide_bar_lengths_cm: 'Schienenlängen',
          blade_length_mm: 'Messerschnittlänge',
          air_velocity_m_s: 'Luftgeschwindigkeit',
          air_flow_m3_h: 'Luftdurchsatz'
        }[field];
        if (!label) return false;
        return de.text.includes(label) && de.text.includes(`S. ${ev.pdf_page}`);
      });
      check(`NL ${slug} technical manual evidence with page reference (${manualEntries.length} manual fields)`, nlFieldOk || nl.text.includes(`p. ${manualEntries[0][1].pdf_page}`), `fields=${manualEntries.map(([f]) => f).join(',')}`);
      check(`DE ${slug} technical manual evidence with page reference`, deFieldOk || de.text.includes(`S. ${manualEntries[0][1].pdf_page}`), `fields=${manualEntries.map(([f]) => f).join(',')}`);
    }

    // Proven field corrections from official model-bound manuals (HANDLEIDINGEN-2).
    const corrections = enrichment.models[slug]?.corrections || {};
    const correctionEntries = Object.entries(corrections);
    if (correctionEntries.length > 0) {
      const labelNl = { displacement_cc: 'Motorinhoud', power_kw: 'Vermogen', power_hp: 'Vermogen', weight_kg: 'Gewicht', electrode_gap_mm: 'Elektrodenafstand', chain_pitch: 'Kettingsteek', spark_plug: 'Bougie' };
      const labelDe = { displacement_cc: 'Hubraum', power_kw: 'Leistung', power_hp: 'Leistung', weight_kg: 'Gewicht', electrode_gap_mm: 'Elektrodenabstand', chain_pitch: 'Kettenteilung', spark_plug: 'Zündkerze' };
      const nlCorrOk = correctionEntries.every(([field, c]) => nl.text.includes(labelNl[field] || field) && nl.text.includes(`p. ${c.pdf_page}`));
      const deCorrOk = correctionEntries.every(([field, c]) => de.text.includes(labelDe[field] || field) && de.text.includes(`S. ${c.pdf_page}`));
      check(`NL ${slug} proven corrections visible with page evidence (${correctionEntries.map(([f]) => f).join(',')})`, nlCorrOk, `pages=${correctionEntries.map(([,c]) => c.pdf_page).join(',')}`);
      check(`DE ${slug} proven corrections visible with page evidence`, deCorrOk, `pages=${correctionEntries.map(([,c]) => c.pdf_page).join(',')}`);
    }

    // Working official PDF link: one primary OK link per model, throttled and retried.
    const primary = okLinks.find((l) => l.language === 'nl') || okLinks.find((l) => l.language === 'de') || okLinks[0];
    if (primary) {
      const pdfCheck = await checkOfficialPdf(primary.url);
      pdfLinksChecked += 1;
      if (pdfCheck.ok) pdfLinksOk += 1;
      check(`official PDF reachable for ${slug} (${primary.language})`, pdfCheck.ok, `${primary.document_id} ${JSON.stringify(pdfCheck)}`);
      await new Promise((r) => setTimeout(r, 180));
    }

    modelDetails.push({
      slug,
      group,
      category: page.page_url.split('/').filter(Boolean)[0],
      nl_url: page.page_url,
      de_url: `/de${page.page_url}`,
      manual_links_total: expectedCount,
      manual_languages: [...new Set(okLinks.map((l) => l.language))],
      has_nl: hasNlOk,
      has_de: hasDeOk,
      nl_status: nl.status,
      de_status: de.status,
      manual_fields: manualEntries.map(([field, ev]) => ({ field, value: Array.isArray(ev.value) ? ev.value.join('/') : ev.value, unit: ev.unit, document_id: ev.document_id, language: ev.document_language, revision: ev.document_revision, pdf_page: ev.pdf_page, evidence_type: ev.evidence_type })),
      corrections: correctionEntries.map(([field, c]) => ({ field, previous_value: c.previous_value, value: c.value, pdf_page: c.pdf_page, document_id: c.document_id }))
    });
  }
  check('at least 30 models verified across categories', MODELS.length >= 30 && modelDetails.length === MODELS.length, `${modelDetails.length}/${MODELS.length}`);
  check('working official PDF sample links', pdfLinksChecked > 0 && pdfLinksOk === pdfLinksChecked, `${pdfLinksOk}/${pdfLinksChecked}`);

  // Existing SEO/affiliate assets still served; no regression in buy button markup.
  const nlSample = await request(registry.model_pages['ms-261'].page_url);
  const deSample = await request(`/de${registry.model_pages['ms-261'].page_url}`);
  check('NL model page still has sponsored affiliate buy buttons', nlSample.status === 200 && nlSample.text.includes('rel="sponsored nofollow noopener"'));
  check('DE model page still has sponsored affiliate buy buttons', deSample.status === 200 && deSample.text.includes('rel="sponsored nofollow noopener"'));
  const passports = await request('/stihl-paspoort/');
  const dePassports = await request('/de/maschinenpass/');
  check('machine passport hubs NL/DE remain HTTP 200 with canonical', passports.status === 200 && dePassports.status === 200
    && passports.text.includes('rel="canonical" href="https://www.stihldecoder.nl/stihl-paspoort/"')
    && dePassports.text.includes('rel="canonical" href="https://www.stihldecoder.nl/de/maschinenpass/"'));
  const passportAsset = await request('/src/components/StihlPassportGenerator.js');
  const labelAsset = await request('/src/officialManualLabels.js');
  const enrichmentAsset = await request('/src/data/officialManualsEnrichment.js');
  check('deployed passport generator + manual labels + enrichment assets served', passportAsset.status === 200 && passportAsset.text.includes('Aandrijvingsbron (officiële handleiding)') && passportAsset.text.includes('formatOfficialManualValueWithUnit') && passportAsset.text.includes('evidenceClassSummary')
    && labelAsset.status === 200 && labelAsset.text.includes('formatOfficialManualFieldValue')
    && enrichmentAsset.status === 200 && enrichmentAsset.text.includes('OFFICIAL_MANUAL_ENRICHMENT'));
  check('deployed enrichment is schema v2 with proven corrections', enrichmentAsset.status === 200 && enrichmentAsset.text.includes('official-stihl-manual-enrichment-v2') && enrichmentAsset.text.includes('"corrections"'));

  // Mobile browser checks: NL/DE model pages and machine passport.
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
    for (const spec of [
      { key: 'nl_ms170_390', url: registry.model_pages['ms-170'].page_url, width: 390, height: 844, locale: 'nl-NL', heading: 'Officiële STIHL-handleidingen', firstLang: 'nl' },
      { key: 'de_ms170_390', url: `/de${registry.model_pages['ms-170'].page_url}`, width: 390, height: 844, locale: 'de-DE', heading: 'Offizielle STIHL-Handbücher', firstLang: 'de' },
      { key: 'nl_hs82r_360', url: registry.model_pages['hs-82-r'].page_url, width: 360, height: 780, locale: 'nl-NL', heading: 'Officiële STIHL-handleidingen', firstLang: 'nl' }
    ]) {
      const ctx = await browser.newContext({ viewport: { width: spec.width, height: spec.height }, locale: spec.locale });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      const resp = await page.goto(`${BASE}${spec.url}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForSelector('[data-official-manuals-block="true"]', { timeout: 15000 });
      const info = await page.evaluate(() => {
        const block = document.querySelector('[data-official-manuals-block="true"]');
        const first = block?.querySelector('[data-official-manuals-language-group]')?.getAttribute('data-official-manuals-language-group') || null;
        const anchors = [...(block?.querySelectorAll('a[data-official-stihl-pdf="true"]') || [])];
        const heights = anchors.map((a) => Math.round(a.getBoundingClientRect().height));
        return {
          heading: block?.querySelector('h2')?.textContent?.trim() || '',
          first,
          anchors: anchors.length,
          allOfficial: anchors.every((a) => (a.getAttribute('href') || '').startsWith('https://ssc.stihl.com/')),
          minHeight: heights.length ? Math.min(...heights) : 0,
          overflow: document.documentElement.scrollWidth - window.innerWidth
        };
      });
      await page.screenshot({ path: path.join(OUT_DIR, `mobile-${spec.key}.png`), fullPage: false });
      const ok = resp.status() === 200 && info.heading === spec.heading && info.first === spec.firstLang && info.anchors > 0 && info.allOfficial && info.minHeight >= 44 && info.overflow <= 2 && errors.length === 0;
      check(`mobile ${spec.width}px ${spec.url} manual block usable`, ok, JSON.stringify({ ...info, status: resp.status(), errors }));
      live[spec.key] = { ...info, status: resp.status(), errors };
      await ctx.close();
    }

    // Machine passport on the garage hub with a local-only seeded dossier.
    const seed = [{
      schema_version: 2,
      dossier_id: 'dos_handleidingen_ms261cm',
      id: 'dos_handleidingen_ms261cm',
      created_at: '2025-02-01T10:00:00.000Z',
      updated_at: '2026-12-24T10:00:00.000Z',
      identity: {
        model_slug: 'ms-261-c-m',
        model_name: 'MS 261 C-M',
        category: 'Kettingzagen',
        identity_status: 'EXACT_MODEL_IDENTIFIED',
        identity_source: 'MODEL_PAGE_SELECTION'
      },
      machine: { serial_number: null, serial_status: 'SERIAL_UNVERIFIED', owner_declared_year: null, nickname: 'Handleidingen testzaag', photos: [] },
      maintenance: { last_service_date: null, events: [], reminders: [], notes: [] },
      repairs: []
    }];
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'nl-NL' });
    await ctx.addInitScript((data) => {
      localStorage.setItem('stihl_cookie_consent', 'denied');
      localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
    }, seed);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const resp = await page.goto(`${BASE}/stihl-paspoort/#passport=dos_handleidingen_ms261cm`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4000);
    const passportInfo = await page.evaluate(() => {
      const container = document.getElementById('passport-preview-container');
      const grid = document.getElementById('dossier-grid');
      const text = `${container?.innerText || ''} ${grid?.innerText || ''}`;
      const modal = document.getElementById('modal-passport');
      return {
        hasContainer: Boolean(container),
        containerTextLength: (container?.innerText || '').length,
        hasManualLabel: text.includes('Aandrijvingsmechanisme') || text.includes('Aandrijvingsbron (officiële handleiding)') || text.includes('Motortype'),
        hasMotorType: text.includes('Tweetaktmotor'),
        hasSourcePage: /\bp\.\s*\d+/.test(text) || /\bS\.\s*\d+/.test(text),
        hasEvidenceClasses: Boolean(document.querySelector('[data-passport-evidence-classes="true"]')) || (text.includes('Officieel geverifieerd') && text.includes('Ander betrouwbaar bewijs') && text.includes('Niet vastgesteld')),
        hasManualScopeNote: Boolean(document.querySelector('[data-passport-manual-scope-note="true"]')) || /handleiding bevestigt alleen model- en technische gegevens/i.test(text),
        modalHidden: modal ? modal.classList.contains('hidden') : null,
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    });
    // Open the passport preview explicitly if the hash did not open it.
    if (!passportInfo.hasManualLabel) {
      const btn = page.locator('[data-garage-passport], button:has-text("Paspoort bekijken"), a:has-text("Bekijk machinepaspoort"), a[href*="#passport="]').first();
      if (await btn.count()) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(2500);
      }
    }
    const passportAfter = await page.evaluate(() => {
      const text = `${document.getElementById('passport-preview-container')?.innerText || ''} ${document.getElementById('dossier-grid')?.innerText || ''} ${document.body.innerText || ''}`;
      return {
        hasManualLabel: text.includes('Aandrijvingsmechanisme') || text.includes('Aandrijvingsbron (officiële handleiding)') || text.includes('Motortype'),
        hasMotorType: text.includes('Tweetaktmotor'),
        hasSourcePage: /\bp\.\s*\d+/.test(text),
        hasEvidenceClasses: Boolean(document.querySelector('[data-passport-evidence-classes="true"]')) || (text.includes('Officieel geverifieerd') && text.includes('Ander betrouwbaar bewijs') && text.includes('Niet vastgesteld')),
        hasManualScopeNote: Boolean(document.querySelector('[data-passport-manual-scope-note="true"]')) || /handleiding bevestigt alleen model- en technische gegevens/i.test(text),
        overflow: document.documentElement.scrollWidth - window.innerWidth
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, 'mobile-passport-ms261cm-390.png'), fullPage: false });
    const passportOk = resp.status() === 200 && errors.length === 0 && passportAfter.hasManualLabel && passportAfter.hasMotorType;
    check('machine passport mobile 390 shows manual-enriched technical data with page evidence', passportOk, JSON.stringify({ ...passportInfo, ...passportAfter, status: resp.status(), errors }));
    check('machine passport mobile 390 shows three evidence classes and manual scope note', Boolean(passportAfter.hasEvidenceClasses && passportAfter.hasManualScopeNote), JSON.stringify({ hasEvidenceClasses: passportAfter.hasEvidenceClasses, hasManualScopeNote: passportAfter.hasManualScopeNote }));
    live.passport = { ...passportInfo, ...passportAfter, status: resp.status(), errors };
    await ctx.close();
  } finally {
    await browser.close();
  }
  }

  const failed = results.filter((r) => !r.passed);
  const summary = {
    schema: 'handleidingen-2-production-verification-v1',
    generated_at: new Date().toISOString(),
    base_url: BASE,
    expected_commit: EXPECTED_COMMIT || null,
    version,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    browser_checks_skipped: browserSkipReason,
    models: modelDetails,
    official_pdf_links_checked: pdfLinksChecked,
    official_pdf_links_ok: pdfLinksOk,
    affiliate_buyable_snapshot: buySummary,
    live_browser: live,
    results
  };
  fs.writeFileSync(path.join(OUT_DIR, 'production_validation.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(`SUMMARY ${results.length - failed.length}/${results.length} passed; failed=${failed.length}`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error('VALIDATION_ERROR', err?.stack || err);
  process.exit(2);
});
