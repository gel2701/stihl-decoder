/**
 * UI-UPDATE local visual + functional verification of marketplace buy buttons.
 * Runs against the local server on 127.0.0.1:3519 (NODE_ENV=test) and writes
 * screenshots + computed-style results to output/ui-update/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { renderCompactBuyOptionsHtml } from '../../src/components/MarketplaceButtons.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASE = 'http://127.0.0.1:3519';
const OUT = __dirname;

function offer(provider, marketplace, id, extra = {}) {
  const url = provider === 'ebay'
    ? `https://www.${marketplace}/itm/${id}?campid=5339245312`
    : (provider === 'bol'
      ? 'https://partner.bol.com/click/click?p=2&t=url&s=1573864&f=TXL&url=https%3A%2F%2Fwww.bol.com%2Fnl%2Fp%2Ftest%2F&subid=test'
      : `https://www.${marketplace}/dp/${id}?tag=${marketplace === 'amazon.de' ? 'srihldecode00-21' : 'srihldecoder2-21'}`);
  return {
    provider, marketplace, display_marketplace: marketplace,
    asin: provider === 'amazon' ? id : null,
    item_id: provider === 'ebay' ? id : null,
    bol_product_id: provider === 'bol' ? id : null,
    offer_id: id, url, brand: 'Bosch', title: `Testoffer ${id}`,
    is_direct: true, is_verified: true,
    match_type: provider === 'amazon' ? 'MANUAL_ASIN' : 'DIRECT_OFFER',
    offer_type: provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN'),
    ships_to_nl: true, shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    ...extra
  };
}

// Deterministic component showcase built from the real central renderer (not an offer fixture in production data).
const showcaseHtml = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="../../css/tailwind.css">
<style>body{margin:0;background:#0B1220;color:#fff;font-family:system-ui,sans-serif;padding:24px}.grid{display:grid;gap:18px;max-width:1120px}.card{background:#111827;border:1px solid #1F2937;border-radius:14px;padding:16px}.h{font-weight:700;margin:0 0 10px;font-size:14px}.row{display:flex;flex-wrap:wrap;gap:10px}</style></head><body>
<div class="grid">
  <div class="card" data-showcase="nl-single"><p class="h">NL — directe koopknoppen per marketplace</p><div class="row">
    ${renderCompactBuyOptionsHtml({ direct_offers: [offer('amazon', 'amazon.nl', 'B0SHOW0001')], search_offers: [] }, { partNumber: '11231602050', locale: 'nl-NL', compact: true })}
    ${renderCompactBuyOptionsHtml({ direct_offers: [offer('ebay', 'ebay.nl', 'v1|100000000001|0')], search_offers: [] }, { partNumber: '11231602050', locale: 'nl-NL', compact: true })}
    ${renderCompactBuyOptionsHtml({ direct_offers: [offer('bol', 'bol.com', '9300000172424720')], search_offers: [] }, { partNumber: '11231602050', locale: 'nl-NL', compact: true })}
  </div></div>
  <div class="card" data-showcase="de-single"><p class="h">DE — direkte Kaufknöpfe je Marktplatz</p><div class="row">
    ${renderCompactBuyOptionsHtml({ direct_offers: [offer('amazon', 'amazon.de', 'B0SHOWDE01')], search_offers: [] }, { partNumber: '11231602050', locale: 'de-DE', compact: true })}
    ${renderCompactBuyOptionsHtml({ direct_offers: [offer('ebay', 'ebay.de', 'v1|100000000002|0')], search_offers: [] }, { partNumber: '11231602050', locale: 'de-DE', compact: true })}
  </div></div>
  <div class="card" data-showcase="nl-search"><p class="h">NL — zoekfallback per marketplace (eerlijk als zoekopdracht)</p><div class="row">
    ${renderCompactBuyOptionsHtml({ direct_offers: [], search_offers: [
      { provider: 'amazon', marketplace: 'amazon.nl', url: 'https://www.amazon.nl/s?k=STIHL+11231602050&tag=srihldecoder2-21', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'ebay', marketplace: 'ebay.nl', url: 'https://www.ebay.nl/sch/i.html?_nkw=STIHL+11231602050&campid=5339245312', is_direct: false, offer_type: 'SEARCH_LINK' },
      { provider: 'bol', marketplace: 'bol.com', url: 'https://www.bol.com/nl/s/?searchtext=STIHL+11231602050', is_direct: false, offer_type: 'SEARCH_LINK' }
    ] }, { partNumber: '11231602050', locale: 'nl-NL', compact: true })}
  </div></div>
</div></body></html>`;
const showcasePath = path.join(OUT, 'showcase.html');
fs.writeFileSync(showcasePath, showcaseHtml, 'utf8');

const results = {
  base: BASE,
  checkedAt: new Date().toISOString(),
  pages: [],
  errors: []
};

const HEX = {
  amazonBg: 'rgb(255, 153, 0)',
  amazonText: 'rgb(17, 17, 17)',
  bolBg: 'rgb(0, 0, 164)',
  bolText: 'rgb(255, 255, 255)',
  ebayText: 'rgb(17, 17, 17)',
  ebayBg: 'rgb(255, 255, 255)',
  ebayRed: 'rgb(229, 50, 56)',
  ebayBlue: 'rgb(0, 100, 210)',
  ebayYellow: 'rgb(245, 175, 2)',
  ebayGreen: 'rgb(134, 184, 23)'
};

async function auditPage(page, name) {
  const result = await page.evaluate((HEX) => {
    const out = { url: location.href, viewport: { width: innerWidth, height: innerHeight }, buttons: [], failures: [], overflow: null };
    const buttons = [...document.querySelectorAll('a.mp-btn')];
    const colorOf = (key) => {
      if (key === 'amazon') return { bg: HEX.amazonBg, color: HEX.amazonText };
      if (key === 'bol') return { bg: HEX.bolBg, color: HEX.bolText };
      if (key === 'ebay') return { bg: HEX.ebayBg, color: HEX.ebayText };
      return null;
    };
    for (const el of buttons) {
      const cs = getComputedStyle(el);
      const provider = String(el.dataset.provider || '').toLowerCase();
      const marketplace = String(el.dataset.marketplace || '').toLowerCase();
      const key = provider.includes('ebay') || marketplace.startsWith('ebay') ? 'ebay'
        : (provider.includes('bol') || marketplace.startsWith('bol') ? 'bol'
          : (provider.includes('amazon') || marketplace.startsWith('amazon') ? 'amazon' : provider));
      const expected = colorOf(key);
      const visible = el.getClientRects().length > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      const item = {
        key, visible,
        text: (el.innerText || '').replace(/\s+/g, ' ').trim(),
        href: el.getAttribute('href') || '',
        rel: el.getAttribute('rel') || '',
        title: el.getAttribute('title') || '',
        backgroundColor: cs.backgroundColor,
        color: cs.color,
        borderRadius: cs.borderRadius,
        borderTopWidth: cs.borderTopWidth,
        backgroundImage: cs.backgroundImage,
        backgroundClip: cs.backgroundClip,
        minHeight: cs.minHeight,
        height: el.getBoundingClientRect().height
      };
      if (expected) {
        if (cs.backgroundColor !== expected.bg) out.failures.push(`${key} background ${cs.backgroundColor} != ${expected.bg}`);
        if (cs.color !== expected.color) out.failures.push(`${key} color ${cs.color} != ${expected.color}`);
      }
      if (key === 'ebay') {
        if (!cs.backgroundImage.includes('conic-gradient')) out.failures.push('eBay border gradient missing');
        for (const color of [HEX.ebayRed, HEX.ebayBlue, HEX.ebayYellow, HEX.ebayGreen]) {
          if (!cs.backgroundImage.includes(color)) out.failures.push(`eBay border missing ${color}`);
        }
        if (cs.borderTopWidth !== '2px') out.failures.push(`eBay border width ${cs.borderTopWidth}`);
        const letters = {};
        for (const l of ['e', 'b', 'a', 'y']) {
          const node = el.querySelector(`.mp-ebay-${l}`);
          letters[l] = node ? getComputedStyle(node).color : null;
        }
        item.ebayLetters = letters;
        if (letters.e !== HEX.ebayRed) out.failures.push(`eBay letter e ${letters.e}`);
        if (letters.b !== HEX.ebayBlue) out.failures.push(`eBay letter b ${letters.b}`);
        if (letters.a !== HEX.ebayYellow) out.failures.push(`eBay letter a ${letters.a}`);
        if (letters.y !== HEX.ebayGreen) out.failures.push(`eBay letter y ${letters.y}`);
      }
      if (visible && el.getBoundingClientRect().height < 43.5) out.failures.push(`touch height ${el.getBoundingClientRect().height}px for ${key}`);
      if (!cs.borderRadius || parseFloat(cs.borderRadius) < 6) out.failures.push(`inconsistent radius ${cs.borderRadius}`);
      if (!item.rel.includes('sponsored')) out.failures.push(`rel missing sponsored for ${key}`);
      out.buttons.push(item);
    }
    for (const chip of document.querySelectorAll('.mp-chip')) {
      const cs = getComputedStyle(chip);
      const key = chip.dataset.providerChip || chip.dataset.partnerGroupLabel;
      const expected = colorOf(key);
      if (expected && cs.backgroundColor !== expected.bg) out.failures.push(`chip ${key} background ${cs.backgroundColor} != ${expected.bg}`);
      if (expected && cs.color !== expected.color) out.failures.push(`chip ${key} color ${cs.color} != ${expected.color}`);
    }
    out.overflow = { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
    out.failures = [...new Set(out.failures)];
    out.summary = {
      buttons: buttons.length,
      providers: [...new Set(out.buttons.map(b => b.key))],
      ebayWordmarks: document.querySelectorAll('.mp-ebay-name').length,
      chips: document.querySelectorAll('.mp-chip').length
    };
    return out;
  }, HEX);
  result.name = name;
  results.pages.push(result);
  if (result.failures.length || result.overflow.hasHorizontalOverflow) {
    results.errors.push(`${name}: ${result.failures.join('; ')}${result.overflow.hasHorizontalOverflow ? '; horizontal overflow' : ''}`);
  }
  return result;
}

async function runPage(browser, { name, url, viewport, openAllDetails = false, pickProvider = null, screenshots = [] }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1200);
  if (openAllDetails) {
    await page.locator('details').evaluateAll((els) => {
      els.forEach((el) => { el.open = true; });
    });
    await page.waitForTimeout(200);
  }
  const audit = await auditPage(page, name);

  let target = null;
  if (pickProvider) {
    const direct = page.locator(`a.mp-btn[data-provider="${pickProvider}"]:not([data-offer-type="SEARCH_LINK"])`);
    if ((await direct.count()) > 0) {
      target = direct.first();
    } else {
      const anyProvider = page.locator(`a.mp-btn[data-provider="${pickProvider}"]`);
      if ((await anyProvider.count()) > 0) target = anyProvider.first();
    }
  }
  if (!target || (await target.count()) === 0) {
    target = page.locator('a.mp-btn').first();
  }
  if ((await target.count()) > 0) {
    const component = target.locator('xpath=ancestor::*[@data-multi-marketplace-buttons][1]');
    const shotTarget = (await component.count()) > 0 ? component.first() : target;
    await shotTarget.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    for (const shot of screenshots) {
      const shotPath = path.join(OUT, shot);
      if (shot.includes('viewport')) {
        await page.screenshot({ path: shotPath });
      } else {
        await shotTarget.screenshot({ path: shotPath });
      }
    }
  }
  await context.close();
  return audit;
}

async function runShowcase(browser, viewport, label) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(pathToFileURL(showcasePath).href, { waitUntil: 'load' });
  await page.waitForTimeout(300);
  const audit = await auditPage(page, `showcase-${label}`);
  await page.screenshot({ path: path.join(OUT, `showcase-${label}.png`), fullPage: true });
  await context.close();
  return audit;
}

const browser = await chromium.launch();
try {
  await runPage(browser, {
    name: 'nl-ms260-desktop',
    url: `${BASE}/kettingzagen/ms-260/`,
    viewport: { width: 1280, height: 900 },
    openAllDetails: true,
    pickProvider: 'bol',
    screenshots: ['nl-ms260-desktop.png', 'nl-ms260-desktop-viewport.png']
  });
  await runPage(browser, {
    name: 'nl-ms260-mobile',
    url: `${BASE}/kettingzagen/ms-260/`,
    viewport: { width: 390, height: 844 },
    openAllDetails: true,
    pickProvider: 'bol',
    screenshots: ['nl-ms260-mobile.png', 'nl-ms260-mobile-viewport.png']
  });
  await runPage(browser, {
    name: 'de-ms260-desktop',
    url: `${BASE}/de/kettingzagen/ms-260/`,
    viewport: { width: 1280, height: 900 },
    openAllDetails: true,
    pickProvider: 'ebay',
    screenshots: ['de-ms260-desktop.png', 'de-ms260-desktop-viewport.png']
  });
  await runPage(browser, {
    name: 'de-ms260-mobile',
    url: `${BASE}/de/kettingzagen/ms-260/`,
    viewport: { width: 390, height: 844 },
    openAllDetails: true,
    pickProvider: 'ebay',
    screenshots: ['de-ms260-mobile.png', 'de-ms260-mobile-viewport.png']
  });
  await runPage(browser, {
    name: 'nl-bol-part-desktop',
    url: `${BASE}/onderdeelnummer/42410074101/`,
    viewport: { width: 1280, height: 900 },
    pickProvider: 'bol',
    screenshots: ['nl-bol-part-desktop.png', 'nl-bol-part-desktop-viewport.png']
  });
  await runPage(browser, {
    name: 'nl-bol-part-mobile',
    url: `${BASE}/onderdeelnummer/42410074101/`,
    viewport: { width: 390, height: 844 },
    pickProvider: 'bol',
    screenshots: ['nl-bol-part-mobile.png', 'nl-bol-part-mobile-viewport.png']
  });
  await runShowcase(browser, { width: 1280, height: 900 }, 'desktop');
  await runShowcase(browser, { width: 390, height: 844 }, 'mobile');
} finally {
  await browser.close();
}

results.summary = {
  pages: results.pages.length,
  totalButtonsAudited: results.pages.reduce((sum, p) => sum + p.summary.buttons, 0),
  providersSeen: [...new Set(results.pages.flatMap(p => p.summary.providers))],
  allPagesWithoutOverflow: results.pages.every(p => !p.overflow.hasHorizontalOverflow),
  errors: results.errors
};
fs.writeFileSync(path.join(OUT, 'verification_results.json'), JSON.stringify(results, null, 2), 'utf8');
console.log(JSON.stringify(results.summary, null, 2));
if (results.errors.length) {
  console.error(results.errors.join('\n'));
  process.exit(1);
}
