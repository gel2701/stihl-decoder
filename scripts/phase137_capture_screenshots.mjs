import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.PHASE137_BASE_URL || 'http://127.0.0.1:3146';
const OUT_DIR = path.resolve('output/phase137/screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const NL_PARTS_PATH = '/kettingzagen/ms-261/onderdelen/';
const DE_PARTS_PATH = '/de/kettingzagen/ms-261/ersatzteile/';
const NL_HUB_PATH = '/stihl-paspoort/';
const DE_HUB_PATH = '/de/meine-maschinen/';

async function prepareContext(browser, viewport, locale) {
  const context = await browser.newContext({ viewport, locale });
  await context.addInitScript(() => {
    window.localStorage.setItem('stihl_cookie_consent', 'denied');
    window.alert = () => {};
    window.confirm = () => true;
  });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/amazon\.|ebay\.|awin\.|bol\.com/i.test(url) && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost')) {
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  return { context, page };
}

async function waitHubReady(page) {
  await page.waitForSelector('[data-psl-hub][data-psl-hub-ready="true"]', { timeout: 15000 });
  await page.waitForTimeout(500);
}

async function seedDutchGarage(page, label = 'desktop') {
  await page.goto(BASE_URL + NL_PARTS_PATH);
  const saves = page.locator('[data-psl-save]');
  await saves.first().waitFor({ state: 'visible' });
  await saves.nth(0).click();
  await saves.nth(1).click();
  await page.locator('[data-psl-watch]').first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT_DIR, `nl-${label}-model-parts-save-watch.png`), fullPage: true });

  const partHref = await page.locator('table tbody tr a[href^="/onderdeelnummer/"]').first().getAttribute('href');
  await page.goto(BASE_URL + partHref);
  const modelSelect = page.locator('[data-psl-model-select]').first();
  await modelSelect.waitFor({ state: 'visible' });
  const optionValues = await modelSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  if (optionValues.length > 1) await modelSelect.selectOption(optionValues[1]);
  await page.locator('[data-psl-save][data-psl-use-model-select]').first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT_DIR, `nl-${label}-part-detail-save.png`), fullPage: true });

  await page.goto(BASE_URL + NL_HUB_PATH);
  await waitHubReady(page);
  const tasks = page.locator('#machinegarage-personal-tasks');
  await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Ketting scherpen');
  await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-01-15');
  await tasks.locator('[data-psl-task-add="true"]').click();
  await tasks.locator('[data-psl-task-id] input[type="number"]').fill('12.50');
  await tasks.locator('[data-psl-task-complete]').click();
  await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Luchtfilter controleren');
  await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-01-16');
  await tasks.locator('[data-psl-task-add="true"]').click();
  await page.waitForTimeout(600);
  await page.locator('#machinegarage-parts-watch').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, `nl-${label}-hub-parts-watch-tasks.png`), fullPage: true });
}

async function seedGermanGarage(page, label = 'desktop') {
  await page.goto(BASE_URL + DE_PARTS_PATH);
  const saves = page.locator('[data-psl-save]');
  await saves.first().waitFor({ state: 'visible' });
  await saves.nth(0).click();
  await saves.nth(1).click();
  await page.locator('[data-psl-watch]').first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT_DIR, `de-${label}-model-parts-save-watch.png`), fullPage: true });

  await page.goto(BASE_URL + DE_HUB_PATH);
  await waitHubReady(page);
  const tasks = page.locator('#machinegarage-personal-tasks');
  await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Kette schärfen');
  await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-02-02');
  await tasks.locator('[data-psl-task-add="true"]').click();
  await page.waitForTimeout(600);
  await page.locator('#machinegarage-parts-watch').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT_DIR, `de-${label}-hub-parts-watch-tasks.png`), fullPage: true });
}

const browser = await chromium.launch({ headless: true });
try {
  {
    const { context, page } = await prepareContext(browser, { width: 1440, height: 1000 }, 'nl-NL');
    await seedDutchGarage(page);
    await context.close();
  }
  {
    const { context, page } = await prepareContext(browser, { width: 390, height: 844 }, 'nl-NL');
    await seedDutchGarage(page, 'mobile-390');
    await context.close();
  }
  {
    const { context, page } = await prepareContext(browser, { width: 360, height: 780 }, 'nl-NL');
    await page.goto(BASE_URL + NL_PARTS_PATH);
    await page.locator('[data-psl-save]').first().waitFor({ state: 'visible' });
    await page.locator('[data-psl-save]').first().click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT_DIR, 'nl-mobile-360-model-parts-save.png'), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await prepareContext(browser, { width: 1440, height: 1000 }, 'de-DE');
    await seedGermanGarage(page);
    await context.close();
  }
  {
    const { context, page } = await prepareContext(browser, { width: 390, height: 844 }, 'de-DE');
    await seedGermanGarage(page, 'mobile-390');
    await context.close();
  }
  console.log('Phase 137 screenshots written to', OUT_DIR);
} finally {
  await browser.close();
}
