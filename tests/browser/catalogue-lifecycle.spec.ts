import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect, fixtureBookId } from './fixtures';

async function lifecycleBackend(page: Page) {
  const state = {
    signedIn: true,
    book: { id: fixtureBookId, title_en: 'Forest discovery', title_vi: 'Đường rừng', author: 'EVG', language: 'bilingual', topic: 'nature',
      location: 'Kệ A', description_en: '', description_vi: '', cover_url: '', content_warning_en: '', content_warning_vi: '', archived_at: null as string | null },
    saves: [] as Record<string, unknown>[], archives: [] as Record<string, unknown>[], searches: [] as string[],
  };
  await page.route('**/auth/v1/logout*', route => { state.signedIn = false; return route.fallback(); });
  await page.route('**/rest/v1/books?*', route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get('id')?.startsWith('eq.')) return route.fulfill({ json: state.book.archived_at && !state.signedIn ? null : state.book });
    if (query.get('id')?.startsWith('neq.')) return route.fulfill({ json: [] });
    // Staff also need an explicit active-only public filter; RLS alone allows staff archives.
    expect(query.get('archived_at')).toBeTruthy();
    const archived = query.get('archived_at') === 'not.is.null';
    const rows = archived === Boolean(state.book.archived_at) ? [state.book] : [];
    return route.fulfill({ json: rows, headers: { 'content-range': rows.length ? '0-0/1' : '*/0' } });
  });
  await page.route('**/rest/v1/book_availability?*', route => route.fulfill({ json: [{ book_id: fixtureBookId, total_copies: 1, available_copies: 1 }] }));
  await page.route('**/rest/v1/rpc/catalogue_features', route => route.fulfill({ json: { version: 2, archive: true, location: true, content_warnings: true } }));
  await page.route('**/rest/v1/rpc/update_catalogue_book', route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    state.saves.push(input);
    state.book.location = String(input.p_location);
    state.book.content_warning_en = String(input.p_content_warning_en);
    state.book.content_warning_vi = String(input.p_content_warning_vi);
    return route.fulfill({ json: fixtureBookId });
  });
  await page.route('**/rest/v1/rpc/update_book_cover', route => route.fulfill({ json: fixtureBookId }));
  await page.route('**/rest/v1/rpc/set_catalogue_book_archived', route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    state.archives.push(input);
    expect(input.p_expected).toMatchObject({ location: state.book.location, content_warning_en: state.book.content_warning_en,
      content_warning_vi: state.book.content_warning_vi, archived_at: state.book.archived_at, total_copies: 1 });
    state.book.archived_at = input.p_archived ? '2026-12-05T14:00:00+00:00' : null;
    return route.fulfill({ json: true });
  });
  for (const rpc of ['search_books', 'staff_search_archived_books']) {
    await page.route(`**/rest/v1/rpc/${rpc}*`, route => {
      state.searches.push(rpc);
      const rows = Boolean(state.book.archived_at) === (rpc === 'staff_search_archived_books') ? [state.book] : [];
      return route.fulfill({ json: rows, headers: { 'content-range': rows.length ? '0-0/1' : '*/0' } });
    });
  }
  return state;
}

test('staff save warnings and Location, archive with history retained, search archives and restore', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  const state = await lifecycleBackend(page);
  await page.goto('/staff/catalogue');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('textbox', { name: 'Location (optional)', exact: true }).fill('Kệ B, hàng 3');
  const warning = page.getByRole('textbox', { name: /Content warning \(English/ });
  await expect(warning).toHaveAttribute('maxlength', '500');
  await warning.fill('Brief scary scenes');
  await page.getByRole('textbox', { name: /Content warning \(Vietnamese/ }).fill('Có cảnh đáng sợ');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catalogue saved.' })).toBeVisible();
  expect(state.saves).toHaveLength(1);
  await page.goto(`/library/${fixtureBookId}`);
  await expect(page.getByText('Kệ B, hàng 3', { exact: true })).toBeVisible();
  await expect(page.getByText('Brief scary scenes', { exact: true })).toBeVisible();
  await page.goto('/staff/catalogue');
  await page.getByRole('button', { name: 'Archive title', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive title', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Forest discovery', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Archived books', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Forest discovery', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a catalogue title' }).fill('duong rung');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/view=archived/);
  await expect.poll(() => state.searches.at(-1)).toBe('staff_search_archived_books');
  await page.screenshot({ path: testInfo.outputPath('archived-catalogue.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Restore title', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore title', exact: true }).click();
  await page.getByRole('link', { name: 'Active books', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Forest discovery', exact: true })).toBeVisible();
  expect(state.archives.map(value => value.p_archived)).toEqual([true, false]);
});

test('archived details suppress borrowing and cached private metadata disappears after sign-out', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await lifecycleBackend(page);
  state.book.archived_at = '2026-12-05T14:00:00+00:00';
  state.book.content_warning_en = 'Brief scary scenes';
  await page.goto('/library');
  await expect(page.getByRole('link', { name: /Forest discovery/ })).toHaveCount(0);
  await page.goto(`/library/${fixtureBookId}`);
  await expect(page.getByRole('heading', { name: 'Forest discovery', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Add to My reading/ })).toHaveCount(0);
  await expect(page.locator('.book-find-panel')).not.toContainText('1 available');
  await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
  await expect(page.getByText('Brief scary scenes', { exact: false })).toBeVisible();
  await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
  await page.getByRole('banner').getByRole('link', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out of this tab', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
  await expect.poll(() => state.signedIn).toBe(false);
  await page.evaluate(bookId => { window.history.pushState(null, '', `/library/${bookId}`); window.dispatchEvent(new PopStateEvent('popstate')); }, fixtureBookId);
  await expect(page.getByRole('heading', { name: 'Forest discovery', exact: true })).toHaveCount(0);
  await expect(page.getByText('Brief scary scenes', { exact: false })).toHaveCount(0);
  await expect(page.locator('.empty-state h1')).toBeVisible();
});
