import type { Page, TestInfo } from '@playwright/test';
import { expect, fixtureBookId, test } from './fixtures';

// Inspect the painted surfaces inside each workspace. Checking root tokens alone
// misses route styles that override a panel after the shared stylesheet loads.
async function checkWorkspace(page: Page, surfaceSelector: string, name: string, testInfo: TestInfo) {
  const surface = page.locator('main').locator(surfaceSelector);
  await expect(surface).toBeVisible();
  const painted = await surface.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.backgroundColor, style.backgroundImage].join(' ');
  });
  expect(painted, 'The main workspace surface uses the official paper or cream-green treatment').toMatch(/rgb\((255, 253, 247|255, 255, 255|241, 246, 237)\)/);
  await expect(page.locator('.evg-shell')).toHaveCSS('background-color', 'rgb(248, 245, 237)');
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await expect(page.locator('.evg-header')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath(`role-${name}-${testInfo.project.name}.png`) });
}

test('student reading uses cream surfaces and Account returns students to My reading', async ({ page, backend }, testInfo) => {
  backend.reading.set('learner', [{
    book_id: fixtureBookId,
    status: 'currently_reading',
    reflection: null,
    updated_at: '2026-11-07T00:00:00Z',
  }]);
  await backend.signIn();
  await expect(page.getByRole('heading', { name: 'A Small Discovery', exact: true })).toBeVisible();
  await checkWorkspace(page, '.reading-card', 'student-reading', testInfo);

  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'A Small Discovery', exact: true })).toBeVisible();
  await expect(page).toHaveURL('/learning');
  await checkWorkspace(page, '.reading-card', 'student-account-redirect', testInfo);
});

test('librarian desk and dashboard use cream surfaces on the official canvas', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  await page.goto('/staff');
  const dashboardLink = page.getByRole('main').getByRole('link', { name: 'Reports', exact: true });
  await expect(dashboardLink).toBeVisible();
  await checkWorkspace(page, '.desk-home__heading', 'librarian-desk', testInfo);

  await dashboardLink.click();
  await expect(page.getByText('No loans need a seven-day overdue follow-up.', { exact: true })).toBeVisible();
  await checkWorkspace(page, '.staff-oversight > .staff-oversight__panel', 'librarian-dashboard', testInfo);
});

test('administrator dashboard uses a paper surface on the official canvas', async ({ page, backend }, testInfo) => {
  await backend.signIn('administrator');
  await page.goto('/admin/settings');
  await expect(page.getByText('librarian@example.invalid', { exact: true })).toBeVisible();
  await checkWorkspace(page, '.staff-access-panel', 'administrator', testInfo);
});
