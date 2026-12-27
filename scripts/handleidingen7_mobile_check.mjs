#!/usr/bin/env node
/**
 * HANDLEIDINGEN-7 — mobile verification at 360px and 390px.
 * Checks the new DE selector/deep links, NL selector, and the MS 260
 * cross-border maintenance button. Never clicks an affiliate link.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const outDir = path.join(rootDir, 'output', 'handleidingen-7', 'mobile');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const report = {
  schema_version: 'handleidingen-7-mobile-check-v1',
  checked_at: new Date().toISOString(),
  base_url: BASE,
  viewports: [360, 390],
  checks: [],
  pages: []
};
const check = (name, passed, detail = '') => {
  report.checks.push({ name, passed: Boolean(passed), detail: String(detail) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${!passed && detail ? ` — ${detail}` : ''}`);
};

for (const width of [360, 390]) {
  const context = await browser.newContext({
    viewport: { width, height: width === 360 ? 780 : 844 },
    locale: 'nl-NL',
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2
  });
  const page = await context.newPage();

  // 1. NL MS 260 compact maintenance: 30030006817 direct cross-border Amazon.de.
  await page.goto(`${BASE}/kettingzagen/ms-260/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const ms260 = await page.evaluate(() => {
    const section = document.querySelector('section[data-maintenance-parts-section="true"]');
    const row = document.querySelector('[data-maintenance-part="30030006817"]');
    const anchors = row ? [...row.querySelectorAll('a[rel="sponsored nofollow noopener"]')] : [];
    const rect = section?.getBoundingClientRect();
    return {
      section: Boolean(section),
      row: Boolean(row),
      direct: row?.getAttribute('data-direct-offer') === 'true',
      links: anchors.map(a => ({
        href: a.getAttribute('href') || '',
        height: Math.round(a.getBoundingClientRect().height),
        visible: a.getBoundingClientRect().width > 0 && a.getBoundingClientRect().height > 0
      })),
      scrollWidth: section?.scrollWidth || 0,
      clientWidth: section?.clientWidth || 0,
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      width: Math.round(rect?.width || 0)
    };
  });
  await page.screenshot({ path: path.join(outDir, `nl-ms260-maintenance-${width}.png`), fullPage: false });
  report.pages.push({ route: '/kettingzagen/ms-260/', viewport: width, kind: 'nl_ms260_maintenance', ...ms260 });
  check(`NL MS 260 @${width}: compact maintenance shows 30030006817 directly`, ms260.section && ms260.row && ms260.direct, JSON.stringify(ms260));
  check(`NL MS 260 @${width}: direct button is Amazon.de with DE tag and >=44px`,
    ms260.links.some(l => /^https:\/\/amazon\.de\/dp\/B07M6Y35WX\?tag=srihldecode00-21/.test(l.href) && l.height >= 44 && l.visible),
    JSON.stringify(ms260.links));
  check(`NL MS 260 @${width}: no horizontal overflow`, !ms260.page_overflow && ms260.scrollWidth <= ms260.clientWidth + 1, `overflow=${ms260.page_overflow} ${ms260.scrollWidth}/${ms260.clientWidth}`);

  // 2. DE HS 86 variant page: selector visible, 44px tab, part present.
  await page.goto(`${BASE}/de/heggenscharen/hs-86/ersatzteile/?variant=t`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const hs86 = await page.evaluate(() => {
    const selector = document.querySelector('[data-de-variant-selector="true"]');
    const tab = document.querySelector('[data-de-variant-tab="t"]');
    const article = document.querySelector('[data-de-part="42377106055"]');
    const anchors = article ? [...article.querySelectorAll('a[rel="sponsored nofollow noopener"]')] : [];
    return {
      selector: Boolean(selector),
      tabs: document.querySelectorAll('[data-de-base-tab], [data-de-config-tab], [data-de-variant-tab]').length,
      tab_height: tab ? Math.round(tab.getBoundingClientRect().height) : 0,
      tab_visible: tab ? tab.getBoundingClientRect().width > 0 && tab.getBoundingClientRect().height > 0 : false,
      part: Boolean(article),
      direct: article?.getAttribute('data-de-has-direct-offer') === 'true',
      links: anchors.map(a => ({ href: a.getAttribute('href') || '', height: Math.round(a.getBoundingClientRect().height), visible: a.getBoundingClientRect().width > 0 && a.getBoundingClientRect().height > 0 })),
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
  await page.screenshot({ path: path.join(outDir, `de-hs86-variant-t-${width}.png`), fullPage: false });
  report.pages.push({ route: '/de/heggenscharen/hs-86/ersatzteile/?variant=t', viewport: width, kind: 'de_hs86_variant', ...hs86 });
  check(`DE HS 86 T @${width}: selector and 44px variant tab visible`, hs86.selector && hs86.tab_visible && hs86.tab_height >= 44, JSON.stringify({ selector: hs86.selector, h: hs86.tab_height, tabs: hs86.tabs }));
  check(`DE HS 86 T @${width}: 42377106055 part card present`, hs86.part, JSON.stringify({ part: hs86.part, direct: hs86.direct }));
  if (hs86.links.length > 0) {
    check(`DE HS 86 T @${width}: visible buy buttons are DE-valid and >=44px`,
      hs86.links.filter(l => l.visible).every(l => /^https:\/\/(amazon\.de|ebay\.de)\//.test(l.href) && l.height >= 44),
      JSON.stringify(hs86.links));
  }
  check(`DE HS 86 T @${width}: no horizontal overflow`, !hs86.page_overflow, `overflow=${hs86.page_overflow}`);

  // 3. DE FR 131 configuration page: exact config tab selected and 44px.
  await page.goto(`${BASE}/de/bosmaaiers/fr-131/ersatzteile/?config=split_drive_tube_backpack`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const fr131 = await page.evaluate(() => {
    const selector = document.querySelector('[data-de-variant-selector="true"]');
    const tab = document.querySelector('[data-de-config-tab="split_drive_tube_backpack"]');
    const article = document.querySelector('[data-de-part="00003503521"]');
    return {
      selector: Boolean(selector),
      config_tab: Boolean(tab),
      tab_height: tab ? Math.round(tab.getBoundingClientRect().height) : 0,
      selected: Boolean(document.querySelector('[data-de-config-selected="split_drive_tube_backpack"]')),
      part: Boolean(article),
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
  await page.screenshot({ path: path.join(outDir, `de-fr131-config-backpack-${width}.png`), fullPage: false });
  report.pages.push({ route: '/de/bosmaaiers/fr-131/ersatzteile/?config=split_drive_tube_backpack', viewport: width, kind: 'de_fr131_config', ...fr131 });
  check(`DE FR 131 config @${width}: config selector, selected notice and 44px tab`, fr131.selector && fr131.config_tab && fr131.tab_height >= 44 && fr131.selected, JSON.stringify(fr131));
  check(`DE FR 131 config @${width}: 00003503521 part card present`, fr131.part, JSON.stringify({ part: fr131.part }));
  check(`DE FR 131 config @${width}: no horizontal overflow`, !fr131.page_overflow, `overflow=${fr131.page_overflow}`);

  // 4. NL HS 86 variant page: 44px selector tab and part visible.
  await page.goto(`${BASE}/heggenscharen/hs-86/onderdelen/?variant=t`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(300);
  const nlHs86 = await page.evaluate(() => {
    const tab = document.querySelector('a[href="?variant=t"]');
    const body = document.body.innerText;
    return {
      tab_height: tab ? Math.round(tab.getBoundingClientRect().height) : 0,
      tab_visible: tab ? tab.getBoundingClientRect().width > 0 && tab.getBoundingClientRect().height > 0 : false,
      part: body.includes('42377106055'),
      page_overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
  await page.screenshot({ path: path.join(outDir, `nl-hs86-variant-t-${width}.png`), fullPage: false });
  report.pages.push({ route: '/heggenscharen/hs-86/onderdelen/?variant=t', viewport: width, kind: 'nl_hs86_variant', ...nlHs86 });
  check(`NL HS 86 T @${width}: variant tab >=44px and 42377106055 present`, nlHs86.tab_visible && nlHs86.tab_height >= 44 && nlHs86.part, JSON.stringify(nlHs86));
  check(`NL HS 86 T @${width}: no horizontal overflow`, !nlHs86.page_overflow, `overflow=${nlHs86.page_overflow}`);

  await context.close();
}

await browser.close();
report.summary = {
  checks_total: report.checks.length,
  checks_passed: report.checks.filter(c => c.passed).length,
  checks_failed: report.checks.filter(c => !c.passed).length,
  failed: report.checks.filter(c => !c.passed)
};
const reportPath = path.join(outDir, 'mobile_check.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: path.relative(rootDir, reportPath), summary: report.summary }, null, 2));
if (report.summary.checks_failed > 0) process.exitCode = 1;
