import { test, expect } from './fixtures';

test('mobile navigation supports keyboard dismissal, route changes and resizing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const navigation = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  const toggle = page.getByRole('button', { name: 'Open menu', exact: true });
  await expect(navigation).toBeHidden();
  await toggle.click();
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link')).toHaveText(['Home', 'Library', 'Explore', 'My reading']);
  await expect(navigation.getByRole('link', { name: 'Home', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await navigation.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page).toHaveURL('/library');
  await expect(navigation).toBeHidden();
  await expect(page.getByRole('main')).toBeFocused();
  await page.setViewportSize({ width: 1100, height: 844 });
  await expect(navigation).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(navigation).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toHaveAttribute('aria-expanded', 'false');
});

test('homepage search and hero links reach Library, Activity and the Vietnamese guide', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search books', exact: true }).fill('Small Discovery');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/\/library\?q=Small\+Discovery$/);
  await expect(page.getByRole('link', { name: /A Small Discovery/ })).toBeVisible();
  await page.goto('/');
  await page.getByRole('link', { name: /Try a short activity/ }).click();
  await expect(page).toHaveURL('/explore?view=activity');
  await expect(page.getByRole('tab', { name: 'Activity', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.goto('/vi');
  await page.getByRole('link', { name: 'Xem hướng dẫn', exact: true }).click();
  await expect(page).toHaveURL('/vi/start');
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
});

test('landing page fits the viewport and reflows with enlarged text in both languages', async ({ page }) => {
  for (const path of ['/', '/vi']) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [1024, 768], [768, 1024], [390, 844], [360, 640]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), `${path} at ${width}x${height}`).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} at ${width}x${height}`).toBeLessThanOrEqual(1);
      for (const selector of ['.home-hero__art img', '.home-art-credit', '.home-search', '.home-actions', '.evg-footer']) {
        const bounds = await page.locator(selector).boundingBox();
        expect(bounds, `${selector} is present`).not.toBeNull();
        expect(bounds!.height, `${selector} has visible height`).toBeGreaterThan(20);
        expect(bounds!.y, `${selector} remains below the header`).toBeGreaterThanOrEqual(0);
        expect(bounds!.y + bounds!.height, `${selector} remains inside ${height}px`).toBeLessThanOrEqual(height + 1);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} with 200% text`).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('English and Vietnamese Home show only the hero without loading a shelf', async ({ page }) => {
  const catalogueRequests: string[] = [];
  page.on('request', request => { if (/\/rest\/v1\/books(?:\?|$)/.test(request.url())) catalogueRequests.push(request.url()); });
  for (const path of ['/', '/vi']) {
    await page.goto(path);
    await expect(page.locator('.home-hero')).toBeVisible();
    await expect(page.locator('.home-hero__art img')).toBeVisible();
    await expect(page.locator('.home-shelf, .home-topics, .home-stack')).toHaveCount(0);
    await expect(page.getByRole('contentinfo').getByRole('navigation')).toBeVisible();
    await expect(page.locator('.evg-footer-intro')).toBeVisible();
    await expect(page.locator('.home-hero__art').getByRole('link', { name: 'People illustrations by Storyset' })).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'People illustrations by Storyset' })).toHaveCount(0);
    const navigation = page.locator('#evg-primary-nav');
    await expect(navigation.locator('a')).toHaveCount(4);
    expect(await navigation.locator('a').evaluateAll(links => links.map(link => link.getAttribute('href')))).toEqual([path, '/library', '/explore', '/learning']);
  }
  expect(catalogueRequests).toEqual([]);
  await page.goto('/library');
  await expect(page.getByRole('contentinfo').getByRole('navigation')).toBeVisible();
});
