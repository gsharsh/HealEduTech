import AxeBuilder from '@axe-core/playwright';
import { test, expect, fixtureBookId } from './fixtures';

test('staff can create, edit and clear a book location and readers see the saved value', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  const book = {
    id: fixtureBookId, title_en: 'Location test', title_vi: 'Sách thử vị trí', author: 'EVG',
    language: 'bilingual', topic: 'nature', location: '', description_en: '', description_vi: '', cover_url: '',
  };
  const payloads: Record<string, unknown>[] = [];
  await page.route('**/rest/v1/books?*', route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('select')?.split(',')).toContain('location');
    return route.fulfill({ json: params.get('id')?.startsWith('eq.') ? book : params.get('id')?.startsWith('neq.') ? [] : [book], headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range' } });
  });
  await page.route('**/rest/v1/book_availability?*', route => route.fulfill({ json: [{ book_id: book.id, total_copies: 1, available_copies: 1 }] }));
  for (const rpc of ['add_book_with_copies', 'set_book_copy_count']) {
    await page.route(`**/rest/v1/rpc/${rpc}`, route => {
      const input = route.request().postDataJSON() as Record<string, unknown>;
      payloads.push(input);
      book.id = String(input.p_id);
      book.title_en = String(input.p_title_en);
      book.title_vi = String(input.p_title_vi);
      book.location = String(input.p_location);
      return route.fulfill({ json: book.id });
    });
  }
  await page.route('**/rest/v1/rpc/update_book_cover', route => route.fulfill({ json: book.id }));
  await page.goto('/staff/catalogue');
  await page.getByRole('button', { name: 'Add book', exact: true }).click();
  await page.getByRole('textbox', { name: 'Title in English', exact: true }).fill('Location test');
  await page.getByRole('textbox', { name: 'Title in Vietnamese', exact: true }).fill('Sách thử vị trí');
  const location = page.getByRole('textbox', { name: 'Location (optional)', exact: true });
  await expect(location).toHaveAttribute('maxlength', '120');
  await location.fill('  Shelf A, Row 2  ');
  await page.screenshot({ path: testInfo.outputPath('cms-location.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save book and copies', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catalogue saved.' })).toBeVisible();
  expect(payloads[0].p_location).toBe('Shelf A, Row 2');
  await page.reload();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(location).toHaveValue('Shelf A, Row 2');
  await location.fill('Kệ B, hàng 3');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catalogue saved.' })).toBeVisible();
  expect(payloads[1].p_location).toBe('Kệ B, hàng 3');
  await page.goto(`/library/${book.id}`);
  const locationFact = page.locator('.book-facts dl > div').filter({ has: page.getByText('Location', { exact: true }) });
  await expect(locationFact.locator('dd')).toHaveText('Kệ B, hàng 3');
  await page.reload();
  await expect(locationFact.locator('dd')).toHaveText('Kệ B, hàng 3');
  await page.screenshot({ path: testInfo.outputPath('book-location.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto('/staff/catalogue');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await location.fill('');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catalogue saved.' })).toBeVisible();
  expect(payloads[2].p_location).toBe('');
  await page.goto(`/library/${book.id}`);
  await expect(locationFact.locator('dd')).toHaveText('Not set yet');
});

for (const locale of ['en', 'vi']) {
  test(`${locale} book information shows a location container for an existing book without a location`, async ({ page }) => {
    await page.goto(`/library/${fixtureBookId}`);
    if (locale === 'vi') await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
    const fact = page.locator('.book-facts dl > div').filter({ has: page.getByText(locale === 'vi' ? 'Vị trí' : 'Location', { exact: true }) });
    await expect(fact.locator('dd')).toHaveText(locale === 'vi' ? 'Chưa cập nhật' : 'Not set yet');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}
