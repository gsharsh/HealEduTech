import { test, expect } from './fixtures';

// Together was retired. Old bookmarks should reach public Explore without
// requesting or changing private notebooks, comments or review queues.
for (const identity of [null, 'learner', 'librarian'] as const) {
  test(`retired Together bookmarks reach public Explore for ${identity ?? 'visitors'}`, async ({ page, backend }) => {
    if (identity) await backend.signIn(identity);
    const privateRequests: string[] = [];
    page.on('request', request => {
      if (/\/rest\/v1\/rpc\/.*(?:learning_project|learning_comment|learning_feedback)/.test(request.url())) privateRequests.push(request.url());
    });
    for (const bookmark of ['/community', '/community#reading-notebook', '/community?student=72000000-0000-4000-8000-000000000001#review-desk-title', '/community#classroom-bookshelf']) {
      await page.goto(bookmark);
      await expect(page).toHaveURL('/explore');
      await expect(page.getByRole('heading', { name: 'Explore', exact: true })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Resources', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.together-page, .together-review-desk, .together-public-shelf')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /Save private draft|Send for showcase review|Approve for showcase/ })).toHaveCount(0);
    }
    expect(privateRequests).toEqual([]);
    await page.getByRole('tab', { name: 'Activity', exact: true }).click();
    await expect(page).toHaveURL('/explore?view=activity');
    await expect(page.getByRole('button', { name: 'Try this activity', exact: true })).toBeVisible();
    await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
    await expect(page.getByRole('heading', { name: 'Khám phá', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Hoạt động', exact: true })).toHaveAttribute('aria-selected', 'true');
  });
}
