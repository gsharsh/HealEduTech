import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';

const officialPalette = {
  '--green': '#286047', '--green-strong': '#194536', '--paper': '#fffdf7',
  '--canvas': '#f8f5ed', '--ink': '#233e32', '--focus': '#286047',
};

for (const route of ['/', '/explore', '/library']) {
  for (const language of ['en', 'vi']) {
    test(`Official cream and green palette remains accessible on ${route} in ${language}`, async ({ page }, testInfo) => {
      await page.goto(route === '/' && language === 'vi' ? '/vi' : route);
      if (route !== '/' && language === 'vi') await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (route === '/') await expect(page.locator('.home-book-grid .catalogue-book-link')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      const actual = await page.evaluate(names => {
        const styles = getComputedStyle(document.documentElement);
        return Object.fromEntries(names.map(name => [name, styles.getPropertyValue(name).trim()]));
      }, Object.keys(officialPalette));
      expect(actual).toEqual(officialPalette);
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(248, 245, 237)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath(`official-${route === '/' ? 'home' : route.slice(1)}-${language}.png`), fullPage: true });
    });
  }
}
