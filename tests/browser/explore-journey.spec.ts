import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';

// External resources are inspected as links, never loaded in these tests.
test('Explore defaults to resources, keeps only the two pilot views, and completes an activity', async ({ page }, testInfo) => {
  const privateReads: string[] = [];
  page.on('request', request => { if (/\/rest\/v1\/(reading_records|learner_interests|books)/.test(request.url())) privateReads.push(request.url()); });
  await page.goto('/explore?topic=science');
  const topic = page.getByRole('combobox', { name: 'Topic', exact: true });
  await expect(topic).toHaveValue('science');
  await expect(page.getByRole('tab', { name: 'Resources', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Books', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'How does a rocket lift off?' })).toHaveCount(0);
  await page.getByRole('button', { name: 'How does a rocket lift off?' }).click();
  await expect(page.getByRole('button', { name: /How does a rocket lift off\?/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: 'How does a rocket lift off?', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Open resource/ })).toHaveAttribute('href', 'https://spaceplace.nasa.gov/launching-into-space/en/');
  await expect(page.getByRole('link', { name: /Open resource/ })).toHaveAttribute('rel', 'noopener noreferrer');
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(page.locator('.explore-activity-materials')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try this activity', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Try this activity', exact: true }).click();
  await expect(page.locator('.explore-activity-steps')).toBeVisible();
  await expect(page.locator('.explore-activity-steps li')).toHaveCount(3);
  await page.getByRole('button', { name: 'I tried it', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('You’ve tried something new.');
  await page.getByRole('button', { name: 'Explore another idea', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Resources', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/topic=science/);
  await expect(page.getByRole('tab', { name: 'Resources', exact: true })).toBeFocused();
  await page.getByRole('tab', { name: 'Resources', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Activity', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Activity', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
  await expect(page.getByRole('tab', { name: 'Hoạt động', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Hoạt động', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Tài liệu', exact: true }).click();
  await expect(page.getByRole('button', { name: /Tên lửa cất cánh như thế nào\?/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Mở tài liệu/ })).toHaveAttribute('href', 'https://spaceplace.nasa.gov/launching-into-space/en/');
  await page.evaluate(() => document.fonts.ready);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(privateReads).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('explore-science-vietnamese.png'), fullPage: true });
});

test('topic changes preserve Activity and each topic has its own working picture and steps', async ({ page }) => {
  await page.goto('/explore?view=activity');
  for (const topic of ['nature', 'stories', 'science']) {
    await page.getByRole('combobox', { name: 'Topic', exact: true }).selectOption(topic);
    await expect(page.getByRole('tab', { name: 'Activity', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.explore-activity-photo')).toBeVisible();
    await expect.poll(() => page.locator('.explore-activity-photo').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.getByRole('button', { name: 'Try this activity', exact: true }).click();
    await expect(page.locator('.explore-activity-steps li')).toHaveCount(3);
  }
  await expect(page.locator('.explore-activity-materials')).toContainText('Two sheets');
});

test('signed-in Explore does not load reading history, interests or catalogue data', async ({ page, backend }) => {
  await backend.signIn();
  const privateReads: string[] = [];
  page.on('request', request => { if (/\/rest\/v1\/(reading_records|learner_interests|books)/.test(request.url())) privateReads.push(request.url()); });
  await page.goto('/explore');
  await expect(page.getByRole('heading', { level: 1, name: 'Explore' })).toBeVisible();
  expect(privateReads).toEqual([]);
});
