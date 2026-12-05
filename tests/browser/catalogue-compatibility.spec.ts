import { test, expect, fixtureBookId } from './fixtures';

test('the library and CMS remain usable before the Location database update', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const book = { id: fixtureBookId, title_en: 'Legacy title', title_vi: 'Sách hiện có', author: 'EVG', language: 'bilingual', topic: 'nature', description_en: '', description_vi: '', cover_url: '' };
  let missingColumnReads = 0;
  let missingLifecycleReads = 0;
  const saves: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/books?*', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('select')?.split(',').includes('location')) {
      missingColumnReads++;
      return route.fulfill({ status: 400, json: { code: '42703', message: 'column books.location does not exist' } });
    }
    if (params.get('select')?.split(',').some(column => ['archived_at', 'content_warning_en', 'content_warning_vi'].includes(column))) {
      missingLifecycleReads++;
      return route.fulfill({ status: 400, json: { code: '42703', message: 'column books.archived_at does not exist' } });
    }
    return route.fulfill({ json: params.get('id')?.startsWith('eq.') ? book : params.get('id')?.startsWith('neq.') ? [] : [book], headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range' } });
  });
  await page.route('**/rest/v1/rpc/set_book_copy_count', route => {
    const payload = route.request().postDataJSON(); saves.push(payload); book.title_en = payload.p_title_en;
    return route.fulfill({ json: fixtureBookId });
  });
  await page.route('**/rest/v1/rpc/update_book_cover', route => route.fulfill({ json: fixtureBookId }));
  await page.goto('/library');
  await expect(page.getByRole('link', { name: /Legacy title/ })).toBeVisible();
  expect(missingColumnReads).toBe(1);
  expect(missingLifecycleReads).toBe(1);
  await page.goto(`/library/${fixtureBookId}`);
  await expect(page.getByRole('heading', { name: 'Legacy title', exact: true })).toBeVisible();
  await page.goto('/staff/catalogue');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /^Location \(optional\)/ })).toBeDisabled();
  await expect(page.getByText('Location will be available after the database update.', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Title in English', exact: true }).fill('Updated legacy title');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Updated legacy title', exact: true })).toBeVisible();
  expect(saves).toHaveLength(1); expect(saves[0]).not.toHaveProperty('p_location');
});
