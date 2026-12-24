import { test, expect } from '@playwright/test';

for (const [prefix, title] of [['', 'Kettingzaag reinigen & onderhouden'], ['/de', 'Reinigung & Pflege der Motorsäge']]) {
  for (const width of [390, 1366]) {
    test(`Cleaning product cards ${prefix || 'NL'} ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const response = await page.goto(`${prefix}/kettingzagen/ms-260/`);
      expect(response.status()).toBe(200);
      const section = page.locator('#cleaning-maintenance-products');
      await expect(section.getByRole('heading', { name: title })).toBeVisible();
      await expect(section.locator('[data-cleaning-product]')).toHaveCount(3);
      await expect(section.locator('[data-cleaning-product="07825168607"] a[rel*="sponsored"]')).toHaveCount(0);
      await expect(section.locator('[data-cleaning-product="07825168004"] a[rel*="sponsored"]')).toHaveCount(0);
      const dimensions = await section.evaluate(el => ({
        overflow: el.scrollWidth > el.clientWidth + 1,
        cardOverflow: [...el.querySelectorAll('article')].some(card => card.scrollWidth > card.clientWidth + 1),
        shortTargets: [...el.querySelectorAll('article a')].filter(a => a.getBoundingClientRect().height < 44).length
      }));
      expect(dimensions).toEqual({ overflow: false, cardOverflow: false, shortTargets: 0 });
    });
  }
}

for (const [path, title, button] of [
  ['/onderhoud-accessoires/', 'STIHL Onderhoud & accessoires', 'Zoeken'],
  ['/de/pflege-zubehoer/', 'STIHL Pflege & Zubehör', 'Suchen']
]) {
  test(`Maintenance accessories catalog ${path} exact search and mobile layout`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const res = await page.goto(path);
    expect(res.status()).toBe(200);
    expect(res.headers()['x-robots-tag']).toContain('noindex');
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.locator('[data-cleaning-product]')).toHaveCount(3);
    await expect(page.locator('#product-07825168607 a[rel*="sponsored"]')).toHaveCount(0);
    await page.locator('#accessory-query').fill('0782 516 8004');
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.locator('[data-cleaning-product]')).toHaveCount(1);
    await expect(page.locator('#product-07825168004')).toBeVisible();
    await expect(page.locator('#product-07825168004 a[rel*="sponsored"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}
