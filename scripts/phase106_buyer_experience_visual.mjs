#!/usr/bin/env node
/**
 * scripts/phase106_buyer_experience_visual.mjs
 *
 * Phase 106 — echte visuele koopervaringcontrole in Chromium (desktop 1440x900
 * en mobiel 390x844) op de lokale server tegen dezelfde database als productie.
 *
 * Meet per prioriteitsmodel:
 * - koopknoppen en hoeveel daarvan direct (/dp/, /itm/) versus zoekfallback zijn;
 * - hoeveel directe kooplinks pas zichtbaar worden na uitklappen (<details>);
 * - horizontale overflow op mobiel;
 * - screenshots per viewport.
 *
 * Activeert niets, klikt geen affiliate-link aan en roept geen marketplace-host
 * aan: elke request buiten de eigen origin wordt geblokkeerd.
 *
 * Gebruik:
 *   node scripts/phase106_buyer_experience_visual.mjs --base=http://127.0.0.1:3100
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const BASE = (process.argv.find((arg) => arg.startsWith('--base=')) || '').slice('--base='.length) || 'http://127.0.0.1:3100';
const OUT_DIR = path.join(rootDir, 'reports', 'phase106_buyer_experience');
const REPORT = path.join(rootDir, 'reports', 'phase106_buyer_experience_visual.json');

const MODELS = ['BG 86', 'MS 201', 'MS 200', 'BR 600', 'MS 210', 'MS 261'];
const VIEWPORTS = [
  { id: 'desktop', width: 1440, height: 900, isMobile: false },
  { id: 'mobile', width: 390, height: 844, isMobile: true }
];

const modelPath = (model) => `/kettingzagen/${model.toLowerCase().replace(/\s+/g, '-')}/onderdelen/`;

function auditPage(page) {
  return page.evaluate(() => {
    const anchors = [...document.querySelectorAll('a[href]')];
    const isAmazon = (href) => /(^|\.)amazon\./i.test(new URL(href, location.href).hostname);
    const isEbay = (href) => /(^|\.)ebay\./i.test(new URL(href, location.href).hostname);
    const isDirect = (href) => /\/dp\/|\/gp\/product\//i.test(href) || /\/itm\//i.test(href);
    const isSearch = (href) => /\/s\?|\/sch\//i.test(href);

    const buy = anchors.filter((a) => isAmazon(a.getAttribute('href')) || isEbay(a.getAttribute('href')));
    const direct = buy.filter((a) => isDirect(a.getAttribute('href')));
    const search = buy.filter((a) => isSearch(a.getAttribute('href')));
    const directHidden = direct.filter((a) => {
      const details = a.closest('details');
      return details && !details.open;
    });
    const rowsWithoutOffer = [...document.querySelectorAll('table tbody tr')].filter((row) => {
      const hasBuy = row.querySelector('a[href*="amazon."], a[href*="ebay."]');
      return !hasBuy;
    }).length;

    return {
      url: location.pathname,
      status_title: document.title,
      buy_anchors: buy.length,
      direct_anchors: direct.length,
      search_fallback_anchors: search.length,
      direct_hidden_until_expanded: directHidden.length,
      direct_visible: direct.length - directHidden.length,
      details_elements: document.querySelectorAll('details').length,
      table_rows: document.querySelectorAll('table tbody tr').length,
      table_rows_without_any_offer: rowsWithoutOffer,
      ask_offer_rows: [...document.querySelectorAll('table tbody tr')].filter((row) =>
        /bekijk onderdeel/i.test(row.textContent || '')
      ).length,
      viewport_tag: document.querySelector('meta[name="viewport"]')?.getAttribute('content') || null,
      horizontal_overflow: document.documentElement.scrollWidth > window.innerWidth,
      scroll_width: document.documentElement.scrollWidth,
      inner_width: window.innerWidth,
      direct_offer_reachable_in_one_click: direct.length > 0 && directHidden.length === 0
    };
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const pages = [];

  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.isMobile,
      hasTouch: viewport.isMobile,
      deviceScaleFactor: 1,
      userAgent: viewport.isMobile
        ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        : undefined
    });
    // Geen enkele marketplace-request: alleen de eigen origin.
    await context.route('**/*', (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === new URL(BASE).hostname || host === '127.0.0.1' || host === 'localhost') {
        route.continue();
      } else {
        route.abort();
      }
    });

    const page = await context.newPage();
    for (const model of MODELS) {
      const url = `${BASE}${modelPath(model)}`;
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const metrics = await auditPage(page);
      const safe = model.toLowerCase().replace(/\s+/g, '-');
      const shot = path.join(OUT_DIR, `${safe}-${viewport.id}.png`);
      await page.screenshot({ path: shot, fullPage: false });
      pages.push({
        model,
        viewport: viewport.id,
        requested: url,
        http_status: response ? response.status() : null,
        final_path: metrics.url,
        screenshot: path.relative(rootDir, shot),
        ...metrics
      });
    }
    await context.close();
  }

  await browser.close();

  const report = {
    schema_version: '1.0.0',
    phase: '106',
    generated_at: new Date().toISOString(),
    base: BASE,
    browser: await (async () => {
      return 'playwright chromium (headless)';
    })(),
    viewports: VIEWPORTS,
    marketplace_requests: 'GEBLOKKEERD: elke request buiten de eigen origin is afgebroken',
    activation_or_click: 'GEEN: er is geen affiliate-link aangeklikt en niets geactiveerd',
    pages
  };
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log('▶ Phase 106 — visuele koopervaring');
  for (const entry of pages) {
    const badge = entry.horizontal_overflow ? 'OVERFLOW' : 'past';
    console.log(
      `  ${entry.viewport.padEnd(7)} ${entry.model.padEnd(7)} HTTP ${entry.http_status} · koopknoppen ${String(entry.buy_anchors).padStart(3)} · direct ${String(entry.direct_anchors).padStart(3)} (verborgen ${entry.direct_hidden_until_expanded}) · zoek ${String(entry.search_fallback_anchors).padStart(3)} · ${badge}`
    );
  }
  console.log(`  screenshots: ${path.relative(rootDir, OUT_DIR)}`);
  console.log(`  rapport    : ${path.relative(rootDir, REPORT)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
