#!/usr/bin/env node
/**
 * HANDLEIDINGEN-5 — mobile buy-route verification (read-only, production).
 *
 * Checks HS 45 (the Clarity recording model) plus a model with collapsible
 * extra maintenance parts on NL and DE at 360px and 390px. Captures element
 * screenshots for visual assessment and records layout/metrics. Never clicks
 * an affiliate link.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const label = argValue('label', 'before');
const outDir = path.resolve(rootDir, argValue('out-dir', 'output/handleidingen-5/mobile'));
fs.mkdirSync(outDir, { recursive: true });

const maintenance = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/maintenance_commerce.json'), 'utf8'));
const detailModels = Object.entries(maintenance.models || {})
  .filter(([, m]) => (m.items || []).some((i) => (i.parts || []).length > 3 || (m.items || []).length > 5))
  .map(([slug]) => slug);
const detailSlug = detailModels.includes('ms-271') ? 'ms-271' : detailModels[0];

const browser = await chromium.launch({ headless: true });
const report = {
  schema_version: 'handleidingen-5-mobile-check-v1',
  checked_at: new Date().toISOString(),
  base_url: BASE,
  label,
  detail_model_slug: detailSlug,
  viewports: [360, 390],
  checks: [],
  pages: []
};

function check(name, passed, detail = '') {
  report.checks.push({ name, passed: Boolean(passed), detail: String(detail) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${!passed && detail ? ` — ${detail}` : ''}`);
}

async function analyzeMaintenance(page, route, width, screenshotBase) {
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const section = page.locator('section[data-maintenance-parts-section="true"]').first();
  const sectionCount = await section.count();
  if (!sectionCount) {
    check(`${route} @${width}: maintenance section exists`, false, 'section missing');
    return null;
  }
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const info = await section.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const anchors = [...el.querySelectorAll('a[rel="sponsored nofollow noopener"]')];
    const manualLinks = [...el.querySelectorAll('a[data-maintenance-manual-link="true"]')];
    const details = el.querySelector('details[data-maintenance-more="true"]');
    const html = el.outerHTML;
    return {
      locale: el.getAttribute('data-maintenance-locale'),
      width: rect.width,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      part_rows: el.querySelectorAll('[data-maintenance-part]').length,
      direct_rows: el.querySelectorAll('[data-maintenance-part][data-direct-offer="true"]').length,
      buttons: anchors.map((a) => {
        const r = a.getBoundingClientRect();
        const href = a.getAttribute('href') || '';
        let host = '';
        try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* empty */ }
        return { text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80), host, height: Math.round(r.height), width: Math.round(r.width) };
      }),
      manual_links: manualLinks.map((a) => ({ text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60), href: a.getAttribute('href') || '' })),
      has_details: Boolean(details),
      details_open: details ? details.open : null,
      has_source_block: html.includes('data-maintenance-manual-link="true"'),
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
  if (info.has_details) {
    await section.locator('details[data-maintenance-more="true"] summary').first().click();
    await page.waitForTimeout(150);
    info.details_open = await section.locator('details[data-maintenance-more="true"]').first().evaluate((d) => d.open);
    info.expanded_rows = await section.locator('details[data-maintenance-more="true"] [data-maintenance-part]').count();
  }
  await page.screenshot({ path: path.join(outDir, `${screenshotBase}-section.png`), fullPage: false });
  await section.screenshot({ path: path.join(outDir, `${screenshotBase}-section-full.png`) });
  return info;
}

for (const width of [360, 390]) {
  const context = await browser.newContext({
    viewport: { width, height: width === 360 ? 780 : 844 },
    locale: width === 360 ? 'nl-NL' : 'nl-NL',
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  const page = await context.newPage();

  // NL HS 45 model page (Clarity HS 45 model route).
  const nlHs = await analyzeMaintenance(page, '/heggenscharen/hs-45/', width, `nl-hs45-${width}`);
  if (nlHs) {
    report.pages.push({ route: '/heggenscharen/hs-45/', viewport: width, lang: 'nl', kind: 'maintenance', ...nlHs });
    check(`NL HS 45 @${width}: section fits viewport width`, nlHs.scrollWidth <= nlHs.clientWidth + 1 && !nlHs.page_overflow, `scroll=${nlHs.scrollWidth} client=${nlHs.clientWidth} pageOverflow=${nlHs.page_overflow}`);
    check(`NL HS 45 @${width}: locale and parts present`, nlHs.locale === 'nl' && nlHs.part_rows >= 1, `locale=${nlHs.locale} parts=${nlHs.part_rows}`);
    check(`NL HS 45 @${width}: direct buy buttons visible and market-valid`, nlHs.buttons.length >= 1 && nlHs.buttons.every((b) => ['amazon.nl', 'ebay.nl'].includes(b.host)), JSON.stringify(nlHs.buttons.map((b) => ({ host: b.host, h: b.height }))));
    check(`NL HS 45 @${width}: buy buttons have >=44px touch height`, nlHs.buttons.every((b) => b.height >= 44), JSON.stringify(nlHs.buttons.map((b) => b.height)));
    check(`NL HS 45 @${width}: official manual source links present`, nlHs.manual_links.length >= 1 && nlHs.manual_links.every((l) => /^https:\/\//.test(l.href)), `links=${nlHs.manual_links.length}`);
  }

  // DE HS 45 model page (Clarity HS 45 recording).
  const deHs = await analyzeMaintenance(page, '/de/heggenscharen/hs-45/', width, `de-hs45-${width}`);
  if (deHs) {
    report.pages.push({ route: '/de/heggenscharen/hs-45/', viewport: width, lang: 'de', kind: 'maintenance', ...deHs });
    check(`DE HS 45 @${width}: section fits viewport width`, deHs.scrollWidth <= deHs.clientWidth + 1 && !deHs.page_overflow, `scroll=${deHs.scrollWidth} client=${deHs.clientWidth} pageOverflow=${deHs.page_overflow}`);
    check(`DE HS 45 @${width}: German locale and parts present`, deHs.locale === 'de' && deHs.part_rows >= 1, `locale=${deHs.locale} parts=${deHs.part_rows}`);
    check(`DE HS 45 @${width}: direct buy buttons visible and DE market-valid`, deHs.buttons.length >= 1 && deHs.buttons.every((b) => ['amazon.de', 'ebay.de'].includes(b.host)), JSON.stringify(deHs.buttons.map((b) => ({ host: b.host, h: b.height }))));
    check(`DE HS 45 @${width}: buy buttons have >=44px touch height`, deHs.buttons.every((b) => b.height >= 44), JSON.stringify(deHs.buttons.map((b) => b.height)));
    check(`DE HS 45 @${width}: official manual source links present`, deHs.manual_links.length >= 1 && deHs.manual_links.every((l) => /^https:\/\//.test(l.href)), `links=${deHs.manual_links.length}`);
  }

  // DE HS 45 parts page: Baugruppe filter bar and buyable-only filter (Clarity-1).
  const dePartsRoute = '/de/heggenscharen/hs-45/ersatzteile/';
  await page.goto(`${BASE}${dePartsRoute}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const filter = page.locator('[data-de-parts-filter-bar="true"]').first();
  const filterCount = await filter.count();
  if (!filterCount) {
    check(`DE HS 45 parts @${width}: Baugruppe filter bar exists`, false, 'missing');
  } else {
    await filter.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => {
      const bar = document.querySelector('[data-de-parts-filter-bar="true"]');
      const selects = [...bar.querySelectorAll('select option')].map((o) => o.textContent.trim());
      const sections = [...document.querySelectorAll('details[data-de-parts-section]')].map((d) => ({
        key: d.getAttribute('data-de-parts-section-key'),
        label: d.querySelector('summary')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) || ''
      }));
      const buttons = [...document.querySelectorAll('a[rel="sponsored nofollow noopener"]')].map((a) => {
        const r = a.getBoundingClientRect();
        const href = a.getAttribute('href') || '';
        let host = '';
        try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* empty */ }
        return { host, height: Math.round(r.height), width: Math.round(r.width), inViewport: r.width > 0 };
      });
      const controls = [...bar.querySelectorAll('input,select,button')].map((el) => {
        const r = el.getBoundingClientRect();
        return { tag: el.tagName, text: (el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 50), height: Math.round(r.height) };
      });
      return {
        status_text: document.getElementById('de-parts-filter-status')?.textContent?.trim() || '',
        select_options: selects,
        section_labels: sections,
        buttons,
        direct_count: Number((bar.textContent.match(/Nur direkt bestellbar \((\d+)\)/) || [])[1] || 0),
        controls,
        page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        bar_scroll: bar.scrollWidth,
        bar_client: bar.clientWidth
      };
    });
    await page.screenshot({ path: path.join(outDir, `de-hs45-parts-${width}-filters.png`), fullPage: false });
    check(`DE HS 45 parts @${width}: no horizontal overflow`, !before.page_overflow && before.bar_scroll <= before.bar_client + 1, `pageOverflow=${before.page_overflow} bar=${before.bar_scroll}/${before.bar_client}`);
    check(`DE HS 45 parts @${width}: Baugruppe names are present (no generic "Baugruppe" labels)`, before.select_options.length >= 2 && before.section_labels.every((s) => s.label && !/^Baugruppe$/i.test(s.label)), JSON.stringify(before.section_labels.slice(0, 4)));
    const controls44 = before.controls.every((c) => c.height >= 44);
    check(`DE HS 45 parts @${width}: filter controls have >=44px touch height`, controls44, JSON.stringify(before.controls.slice(0, 8)));
    check(`DE HS 45 parts @${width}: direct buy buttons exist and are DE-only`, before.buttons.length >= 1 && before.buttons.every((b) => ['amazon.de', 'ebay.de'].includes(b.host)), JSON.stringify(before.buttons.slice(0, 4).map((b) => b.host)));

    // Apply buyable-only filter and verify it works without breaking layout.
    const buyOnly = filter.locator('[data-de-buyable-only]').first();
    if (await buyOnly.count()) {
      const beforePressed = await buyOnly.getAttribute('aria-pressed');
      await buyOnly.click();
      await page.waitForTimeout(200);
      const afterFilter = await page.evaluate(() => {
        const bar = document.querySelector('[data-de-parts-filter-bar="true"]');
        const openOrVisible = [...document.querySelectorAll('details[data-de-parts-section]')].filter((d) => !d.hidden && d.style.display !== 'none');
        const visibleParts = [...document.querySelectorAll('[data-de-parts-section] [data-part-row], [data-de-parts-section] [data-part-card], [data-de-parts-section] a[data-de-part-link]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }).length;
        return {
          pressed: bar.querySelector('[data-de-buyable-only]')?.getAttribute('aria-pressed'),
          status_text: document.getElementById('de-parts-filter-status')?.textContent?.trim() || '',
          visible_sections: openOrVisible.length,
          visible_parts: visibleParts,
          page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      });
      await page.screenshot({ path: path.join(outDir, `de-hs45-parts-${width}-buyable-filter.png`), fullPage: false });
      check(`DE HS 45 parts @${width}: buyable-only filter toggles and updates status`,
        afterFilter.pressed === 'true' && afterFilter.pressed !== beforePressed && afterFilter.status_text.length > 0 && !afterFilter.page_overflow,
        JSON.stringify({ beforePressed, afterFilter }));
      report.pages.push({ route: dePartsRoute, viewport: width, lang: 'de', kind: 'parts_filter', before, after: afterFilter });
      await buyOnly.click();
      await page.waitForTimeout(120);
    } else {
      report.pages.push({ route: dePartsRoute, viewport: width, lang: 'de', kind: 'parts_filter', before });
    }
  }

  // Collapsible extra maintenance parts at both widths (MS 271 or fallback details model).
  const detailRoute = `/kettingzagen/${detailSlug}/`;
  const detail = await analyzeMaintenance(page, detailRoute, width, `nl-details-${detailSlug}-${width}`);
  if (detail) {
    report.pages.push({ route: detailRoute, viewport: width, lang: 'nl', kind: 'maintenance_details', ...detail });
    check(`NL ${detailSlug} @${width}: extra maintenance details expand`, detail.has_details && detail.details_open === true && detail.expanded_rows >= 1, JSON.stringify({ has: detail.has_details, open: detail.details_open, rows: detail.expanded_rows }));
    check(`NL ${detailSlug} @${width}: expanded section fits viewport`, detail.scrollWidth <= detail.clientWidth + 1 && !detail.page_overflow, `scroll=${detail.scrollWidth}/${detail.clientWidth}`);
    check(`NL ${detailSlug} @${width}: buttons remain market-valid after expand`, detail.buttons.length >= 1 && detail.buttons.every((b) => ['amazon.nl', 'ebay.nl'].includes(b.host) && b.height >= 44), JSON.stringify(detail.buttons.slice(0, 4).map((b) => ({ host: b.host, h: b.height }))));
  }
  const deDetailRoute = `/de/kettingzagen/${detailSlug}/`;
  const deDetail = await analyzeMaintenance(page, deDetailRoute, width, `de-details-${detailSlug}-${width}`);
  if (deDetail) {
    report.pages.push({ route: deDetailRoute, viewport: width, lang: 'de', kind: 'maintenance_details', ...deDetail });
    check(`DE ${detailSlug} @${width}: extra maintenance details expand`, deDetail.has_details && deDetail.details_open === true && deDetail.expanded_rows >= 1, JSON.stringify({ has: deDetail.has_details, open: deDetail.details_open, rows: deDetail.expanded_rows }));
    check(`DE ${detailSlug} @${width}: expanded section fits viewport`, deDetail.scrollWidth <= deDetail.clientWidth + 1 && !deDetail.page_overflow, `scroll=${deDetail.scrollWidth}/${deDetail.clientWidth}`);
    check(`DE ${detailSlug} @${width}: buttons remain DE market-valid after expand`, deDetail.buttons.length >= 1 && deDetail.buttons.every((b) => ['amazon.de', 'ebay.de'].includes(b.host) && b.height >= 44), JSON.stringify(deDetail.buttons.slice(0, 4).map((b) => ({ host: b.host, h: b.height }))));
  }

  // NL HS 45 parts page: no mobile overflow and buy buttons touch-safe.
  const nlPartsRoute = '/heggenscharen/hs-45/onderdelen/';
  await page.goto(`${BASE}${nlPartsRoute}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(250);
  const nlParts = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('a[rel="sponsored nofollow noopener"]')].map((a) => {
      const r = a.getBoundingClientRect();
      const href = a.getAttribute('href') || '';
      let host = '';
      try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* empty */ }
      return { host, height: Math.round(r.height), width: Math.round(r.width), visible: r.width > 0 && r.height > 0 };
    });
    return {
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      buttons,
      has_filter: Boolean(document.querySelector('[data-de-parts-filter-bar="true"]'))
    };
  });
  await page.screenshot({ path: path.join(outDir, `nl-hs45-parts-${width}.png`), fullPage: false });
  report.pages.push({ route: nlPartsRoute, viewport: width, lang: 'nl', kind: 'parts_page', ...nlParts });
  check(`NL HS 45 parts @${width}: no horizontal overflow`, !nlParts.page_overflow, `overflow=${nlParts.page_overflow}`);
  check(`NL HS 45 parts @${width}: direct buttons are NL market-valid and >=44px`,
    nlParts.buttons.filter((b) => b.visible).length >= 1 && nlParts.buttons.filter((b) => b.visible).every((b) => ['amazon.nl', 'ebay.nl'].includes(b.host) && b.height >= 44),
    JSON.stringify(nlParts.buttons.slice(0, 5).map((b) => ({ host: b.host, h: b.height, visible: b.visible }))));

  await context.close();
}

await browser.close();
report.summary = {
  checks_total: report.checks.length,
  checks_passed: report.checks.filter((c) => c.passed).length,
  checks_failed: report.checks.filter((c) => !c.passed).length,
  failed: report.checks.filter((c) => !c.passed)
};
const reportPath = path.join(outDir, `mobile_check_${label}.json`);
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: path.relative(rootDir, reportPath), summary: report.summary }, null, 2));
if (report.summary.checks_failed > 0) process.exitCode = 1;
