import { test, expect } from '@playwright/test';
import path from 'node:path';

test('direct merchant CTAs and chips use brand colors; search and generic CTAs do not', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(`<a id="amazon" data-provider="amazon" data-direct-buy="true" class="inline-flex bg-orange-600 text-white">Koop bij Amazon</a>
    <a id="ebay" data-provider="ebay" data-direct-buy="true" class="inline-flex bg-gray-900 text-gray-100">Kaufen bei eBay</a>
    <a id="bol" data-provider="bol" data-garage-offer="true" class="inline-flex bg-orange-600 text-white">Koop bij Bol</a>
    <a id="guide" data-marketplace="amazon.de" data-direct-buy="true" class="inline-flex bg-orange-600 text-white">Kaufen bei Amazon</a>
    <a id="kit" data-provider="ebay" data-link-type="DIRECT_OFFER" class="inline-flex bg-gray-900 text-gray-100">Kaufen bei eBay</a>
    <span id="chip" data-provider-chip="amazon" class="bg-gray-900 text-gray-200">Amazon</span>
    <a id="search" data-provider="amazon" data-direct-buy="false" class="bg-gray-900 text-gray-200">Zoek op Amazon</a>
    <span id="summary" class="bg-orange-600 text-white">Bekijk koopopties (2)</span>`);
  await page.addStyleTag({ path: path.resolve('css/tailwind.css') });
  await page.addStyleTag({ path: path.resolve('css/styles.css') });
  for (const [id, bg, fg] of [['amazon','rgb(255, 153, 0)','rgb(17, 24, 39)'], ['ebay','rgb(54, 101, 243)','rgb(255, 255, 255)'], ['bol','rgb(0, 0, 164)','rgb(255, 255, 255)'], ['guide','rgb(255, 153, 0)','rgb(17, 24, 39)'], ['kit','rgb(54, 101, 243)','rgb(255, 255, 255)']]) {
    const cta = page.locator('#' + id);
    await expect(cta).toHaveCSS('background-color', bg);
    await expect(cta).toHaveCSS('color', fg);
    await expect(cta).toHaveCSS('min-height', '44px');
  }
  await expect(page.locator('#chip')).toHaveCSS('background-color', 'rgb(255, 153, 0)');
  await expect(page.locator('#search')).not.toHaveCSS('background-color', 'rgb(255, 153, 0)');
  await expect(page.locator('#summary')).toHaveCSS('background-color', 'rgb(194, 65, 12)');
});
