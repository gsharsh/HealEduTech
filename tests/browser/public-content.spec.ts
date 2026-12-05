import { test, expect } from './fixtures';
test('books remain available in Library after removing the Home shelf', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.locator('.catalogue-book-card')).toHaveCount(0);
  await page.getByRole('link', { name: /Browse books/ }).click();
  await expect(page).toHaveURL('/library');
  const card = page.locator('.catalogue-book-card').filter({ has: page.getByRole('heading', { name: 'A Small Discovery', exact: true }) });
  await expect(card).toBeVisible();
  await expect(card.getByRole('link')).toHaveAttribute('href', /\/library\/71000000-0000-4000-8000-000000000001/);
  await card.screenshot({ path: testInfo.outputPath(`book-card-library-${testInfo.project.name}.png`) });
});

test('Explore is resource-led and does not duplicate the Library book shelf', async ({ page }) => {
  await page.goto('/explore');
  await expect(page.getByRole('tab', { name: 'Books', exact: true })).toHaveCount(0);
  await expect(page.locator('.catalogue-book-card')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Something to discover', exact: true })).toBeVisible();
});

test('help contents links focus the chosen section without losing its language', async ({ page }, testInfo) => {
  for (const path of ['/help', '/vi/help']) {
    await page.goto(path);
    const contents = page.locator('.information-index');
    await expect(contents.getByRole('link')).toHaveCount(6);
    await contents.getByRole('link').nth(4).click();
    await expect(page).toHaveURL(`${path}#help-5`);
    const sectionTitle = page.locator('#help-5');
    await expect(sectionTitle).toBeFocused();
    await expect.poll(async () => {
      const title = await sectionTitle.boundingBox();
      const header = await page.locator('.evg-header').boundingBox();
      return title && header ? title.y - (header.y + header.height) : -1;
    }).toBeGreaterThanOrEqual(0);
    await expect(page.locator('html')).toHaveAttribute('lang', path.startsWith('/vi') ? 'vi' : 'en');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.goto('/privacy');
  await page.screenshot({ path: testInfo.outputPath('privacy-contents.png'), fullPage: true });
});

test('book cards have a descriptive single link, navigable title and full-card click target', async ({ page }) => {
  await page.goto('/library');
  const card = page.locator('.catalogue-book-card').first();
  const link = card.getByRole('link', { name: /A Small Discovery/ });
  await expect(card.getByRole('heading', { name: 'A Small Discovery', exact: true, level: 2 })).toBeVisible();
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAccessibleName(/A Small Discovery.*1 copy available/);
  await expect(card.getByRole('link')).toHaveCount(1);
  const cover = await card.locator('.book-cover').boundingBox();
  if (!cover) throw new Error('The catalogue cover must have a visible click target.');
  await page.mouse.click(cover.x + cover.width / 2, cover.y + cover.height / 2);
  await expect(page).toHaveURL(/\/library\/71000000-0000-4000-8000-000000000001\?/);
  await expect(page.getByRole('heading', { name: 'A Small Discovery', exact: true, level: 1 })).toBeVisible();
});

test('retired community bookmarks reach readable public resources at narrow widths', async ({ page }, testInfo) => {
  await page.goto('/community#classroom-bookshelf');
  await expect(page).toHaveURL('/explore');
  await expect(page.getByRole('heading', { name: 'Something to discover', exact: true })).toBeVisible();
  await expect(page.locator('.explore-resources .explore-resource')).toHaveCount(2);
  await expect(page.locator('.together-examples, .showcase-grid')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('public-resources.png'), fullPage: true });
  for (const width of [320, 760, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});
