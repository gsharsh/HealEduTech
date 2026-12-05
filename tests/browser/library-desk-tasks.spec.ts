import AxeBuilder from '@axe-core/playwright';
import type { Page, Route } from '@playwright/test';
import { test, expect, fixtureBookId } from './fixtures';

const studentId = '72000000-0000-4000-8000-000000000001';
const otherStudentId = '72000000-0000-4000-8000-000000000002';
const freeCopyId = '73000000-0000-4000-8000-000000000001';
const borrowedCopyId = '73000000-0000-4000-8000-000000000002';
const damagedCopyId = '73000000-0000-4000-8000-000000000003';
const archivedCopyId = '73000000-0000-4000-8000-000000000004';
const host = 'https://release-check.supabase.co';
const reply = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json });

async function installDesk(page: Page) {
  const copies = [
    { id: freeCopyId, book_id: fixtureBookId, inventory_code: 'EVG-FREE-01', condition: 'usable', shelf_location: 'A', books: { title_en: 'A Small Discovery', title_vi: 'Một khám phá nhỏ' } },
    { id: borrowedCopyId, book_id: fixtureBookId, inventory_code: 'EVG-LOAN-02', condition: 'usable', shelf_location: 'A', books: { title_en: 'A Small Discovery', title_vi: 'Một khám phá nhỏ' } },
    { id: damagedCopyId, book_id: fixtureBookId, inventory_code: 'EVG-DAMAGED-03', condition: 'damaged', shelf_location: 'A', books: { title_en: 'A Small Discovery', title_vi: 'Một khám phá nhỏ' } },
    { id: archivedCopyId, book_id: fixtureBookId, inventory_code: 'EVG-ARCHIVED-04', condition: 'usable', shelf_location: 'A', books: { title_en: 'Archived discovery', title_vi: 'Sách đã ẩn', archived_at: '2026-12-05T12:00:00Z' } },
  ];
  type Loan = {
    id: string; borrower_user_id: string; borrower_name: string; borrower_email: string; preferred_language: string; student_code?: string; school?: string; class_name?: string;
    copy_id: string; inventory_code: string; book_id: string; title_en: string; title_vi: string;
    checked_out_at: string; due_date: string; days_overdue: number; resolved_at: string | null;
    resolution: string | null; return_condition: string | null; latest_contact_at: string | null; latest_contact_by: string | null;
  };
  const loans: Loan[] = [{
    id: '74000000-0000-4000-8000-000000000001', borrower_user_id: otherStudentId, borrower_name: 'Other learner', borrower_email: '', preferred_language: 'en', student_code: '5678', school: 'Synthetic Primary School', class_name: '4B',
    copy_id: borrowedCopyId, inventory_code: 'EVG-LOAN-02', book_id: fixtureBookId, title_en: 'A Small Discovery', title_vi: 'Một khám phá nhỏ',
    checked_out_at: '2026-11-01T00:00:00Z', due_date: '2099-11-30', days_overdue: 0, resolved_at: null, resolution: null, return_condition: null, latest_contact_at: null, latest_contact_by: null,
  }];
  const state = { copies, loans, enabled: true, failCheckout: false, failResolution: false, failLoanList: false, checkouts: [] as Record<string, unknown>[], resolutions: [] as Record<string, unknown>[], loanQueries: [] as Record<string, unknown>[] };
  await page.route(`${host}/rest/v1/circulation_policy?*`, route => reply(route, { enabled: state.enabled, max_active_loans: 3, timezone: 'Asia/Ho_Chi_Minh' }));
  await page.route(`${host}/rest/v1/circulation_borrowers?*`, route => reply(route, [{ user_id: studentId, display_name: 'Synthetic learner', student_code: '1234', school: 'Synthetic Primary School', class_name: '4A', eligible: true }, { user_id: otherStudentId, display_name: 'Other learner', student_code: '5678', school: 'Synthetic Primary School', class_name: '4B', eligible: true }]));
  await page.route(`${host}/rest/v1/book_copies?*`, route => reply(route, state.copies));
  await page.route(`${host}/rest/v1/loans?*`, route => reply(route, state.loans.filter(l => !l.resolved_at).map(l => ({ copy_id: l.copy_id }))));
  await page.route(`${host}/rest/v1/rpc/staff_list_loans`, route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    state.loanQueries.push(input);
    if (state.failLoanList) return reply(route, { code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic lookup failure' }, 503);
    const query = String(input.p_search ?? '').toLowerCase();
    const rows = state.loans.filter(loan => {
      if (input.p_status === 'active' && loan.resolved_at) return false;
      if (input.p_status === 'returned' && loan.resolution !== 'returned') return false;
      if (input.p_status === 'lost' && loan.resolution !== 'lost') return false;
      if (input.p_status === 'overdue' && (loan.resolved_at || !loan.days_overdue)) return false;
      if (input.p_student_id && input.p_student_id !== loan.borrower_user_id) return false;
      if (input.p_book_id && input.p_book_id !== loan.book_id) return false;
      return `${loan.borrower_name} ${loan.student_code ?? ''} ${loan.school ?? ''} ${loan.class_name ?? ''} ${loan.inventory_code} ${loan.title_en}`.toLowerCase().includes(query);
    });
    const index = Number(input.p_page ?? 1), size = Number(input.p_page_size ?? 25);
    return reply(route, { items: rows.slice((index - 1) * size, index * size), total: rows.length, page: index, page_size: size });
  });
  await page.route(`${host}/rest/v1/rpc/checkout_circulation_copy`, route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    state.checkouts.push(input);
    if (state.failCheckout) return reply(route, { code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic checkout failure' }, 503);
    const bookCopy = state.copies.find(c => c.id === input.p_copy_id)!;
    const loan: Loan = { ...state.loans[0], id: '74000000-0000-4000-8000-000000000002', borrower_user_id: String(input.p_borrower_user_id), borrower_name: 'Synthetic learner', student_code: '1234', class_name: '4A', copy_id: bookCopy.id, inventory_code: bookCopy.inventory_code, due_date: String(input.p_due_date), resolved_at: null, resolution: null, return_condition: null };
    state.loans.push(loan);
    return reply(route, loan);
  });
  await page.route(`${host}/rest/v1/rpc/resolve_circulation_loan`, route => {
    const input = route.request().postDataJSON() as Record<string, unknown>;
    state.resolutions.push(input);
    if (state.failResolution) return reply(route, { code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic return failure' }, 503);
    const loan = state.loans.find(l => l.id === input.p_loan_id)!;
    loan.resolved_at = '2026-12-05T07:00:00Z'; loan.resolution = String(input.p_resolution); loan.return_condition = input.p_return_condition as string | null;
    state.copies.find(c => c.id === loan.copy_id)!.condition = loan.resolution === 'lost' ? 'lost' : loan.return_condition!;
    return reply(route, loan);
  });
  return state;
}

test('Library desk foregrounds daily tasks and keeps a single staff navigation row', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  await installDesk(page);
  await page.goto('/staff');
  await expect(page.getByRole('heading', { level: 1, name: 'Library desk', exact: true })).toBeVisible();
  const header = page.getByRole('banner');
  await expect(header.getByRole('link', { name: 'Library desk', exact: true })).toBeVisible();
  await expect(header.getByRole('link', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Lend a book/ })).toBeInViewport();
  await expect(page.getByRole('tab', { name: /Return a book/ })).toBeInViewport();
  await expect(page.locator('.desk-tools')).toHaveCount(0);
  const tools = page.locator('.evg-staff-nav');
  for (const [name, path] of [['Catalogue', '/staff/catalogue'], ['Students', '/staff/students'], ['Borrow & return', '/staff']]) {
    const link = tools.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', path);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('desk-lend.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('lending reviews the exact copy, cancels safely and excludes borrowed or damaged inventory', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  const state = await installDesk(page);
  await page.goto('/staff');
  const form = page.locator('.circulation-checkout');
  await expect(form.getByRole('combobox').nth(1).locator(`option[value="${borrowedCopyId}"], option[value="${damagedCopyId}"], option[value="${archivedCopyId}"]`)).toHaveCount(0);
  await form.getByRole('combobox').nth(0).selectOption(studentId);
  await form.getByRole('combobox').nth(1).selectOption(freeCopyId);
  await form.getByLabel('Due date', { exact: true }).fill('2099-11-30');
  await form.getByRole('button', { name: 'Review loan', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Synthetic learner');
  await expect(dialog).toContainText('EVG-FREE-01');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('lend-review.png') });
  await page.keyboard.press('Escape');
  expect(state.checkouts).toHaveLength(0);
  await form.getByRole('button', { name: 'Review loan', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm loan', exact: true }).click();
  await expect.poll(() => state.checkouts.length).toBe(1);
  expect(state.checkouts[0]).toMatchObject({ p_borrower_user_id: studentId, p_copy_id: freeCopyId, p_due_date: '2099-11-30' });
  await expect(form.getByRole('combobox').nth(1).locator(`option[value="${freeCopyId}"]`)).toHaveCount(0);
});

test('return search uses active loans and damaged returns remain unavailable to lend', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  const state = await installDesk(page);
  await page.goto('/staff');
  await page.getByRole('tab', { name: /Return a book/ }).click();
  const panel = page.getByRole('tabpanel', { name: /Return a book/ });
  await panel.getByRole('searchbox').fill('EVG-LOAN-02');
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  await expect.poll(() => state.loanQueries.some(q => q.p_status === 'active' && q.p_search === 'EVG-LOAN-02')).toBe(true);
  await panel.getByRole('button', { name: 'Return book', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('EVG-LOAN-02');
  await dialog.getByRole('radio', { name: 'Damaged', exact: true }).check();
  await page.screenshot({ path: testInfo.outputPath('return-review.png') });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.resolutions).toHaveLength(0);
  await panel.getByRole('button', { name: 'Return book', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Damaged', exact: true }).check();
  await dialog.getByRole('button', { name: 'Confirm return', exact: true }).click();
  await expect.poll(() => state.resolutions.length).toBe(1);
  expect(state.resolutions[0]).toMatchObject({ p_loan_id: state.loans[0].id, p_resolution: 'returned', p_return_condition: 'damaged' });
  await expect(panel.getByRole('button', { name: 'Return book', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: /Lend a book/ }).click();
  await expect(page.locator('.circulation-checkout').getByRole('combobox').nth(1).locator(`option[value="${borrowedCopyId}"]`)).toHaveCount(0);
});

test('failed returns keep the draft and reuse their request id when retried', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page); state.failResolution = true;
  await page.goto('/staff');
  await page.getByRole('tab', { name: /Return a book/ }).click();
  await page.getByRole('tabpanel', { name: /Return a book/ }).getByRole('button', { name: 'Return book', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Confirm return', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(state.loans[0].resolved_at).toBeNull();
  state.failResolution = false;
  await dialog.getByRole('button', { name: 'Confirm return', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.resolutions).toHaveLength(2);
  expect(state.resolutions[0].p_request_id).toBe(state.resolutions[1].p_request_id);
});

test('disabled lending policy remains enforced', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page); state.enabled = false;
  await page.goto('/staff');
  await expect(page.locator('.circulation-checkout').getByRole('button', { name: 'Review loan', exact: true })).toBeDisabled();
  expect(state.checkouts).toHaveLength(0);
});

test('learner access remains enforced and student Account redirects to My reading', async ({ page, backend }) => {
  await backend.signIn('learner');
  await page.goto('/staff');
  await expect(page.getByRole('tab', { name: /Lend a book/ })).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Library desk', exact: true })).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Account', exact: true })).toHaveCount(0);
  await page.goto('/account');
  await expect(page).toHaveURL('/learning');
});

test('failed loan lookups show a recoverable error and return searches reset pagination', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page); state.failLoanList = true;
  await page.goto('/staff');
  const records = page.locator('.desk-records');
  await expect(records.getByRole('alert')).toBeVisible();
  await expect(records.getByRole('status')).toHaveCount(0);
  state.failLoanList = false;
  await records.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(records.locator('.desk-record-row')).toHaveCount(1);
  await page.goto('/staff?page=99');
  await page.getByRole('tab', { name: /Return a book/ }).click();
  const panel = page.getByRole('tabpanel', { name: /Return a book/ });
  await panel.getByRole('searchbox').fill('EVG-LOAN-02');
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Return book', exact: true })).toBeVisible();
  expect(state.loanQueries.at(-1)).toMatchObject({ p_page: 1, p_status: 'active', p_search: 'EVG-LOAN-02' });
});

test('a refreshed unavailable copy cannot be committed from an open loan review', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page);
  await page.goto('/staff');
  const form = page.locator('.circulation-checkout');
  await form.getByRole('combobox').nth(0).selectOption(studentId);
  await form.getByRole('combobox').nth(1).selectOption(freeCopyId);
  await form.getByLabel('Due date', { exact: true }).fill('2099-11-30');
  await form.getByRole('button', { name: 'Review loan', exact: true }).click();
  state.copies[0].condition = 'damaged';
  await page.evaluate(() => window.dispatchEvent(new Event('staff-data-changed')));
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Confirm loan', exact: true })).toBeDisabled();
  expect(state.checkouts).toHaveLength(0);
});

test('Vietnamese daily tasks reflow and use keyboard tab navigation', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  await installDesk(page);
  await page.goto('/staff');
  await page.getByRole('switch', { name: 'Tiếng Việt / Vietnamese' }).click();
  const lending = page.getByRole('tab', { name: /Cho mượn sách/ });
  await lending.focus(); await page.keyboard.press('ArrowRight');
  const returning = page.getByRole('tab', { name: /Nhận trả sách/ });
  await expect(returning).toBeFocused();
  await expect(returning).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('desk-return-vi.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('no-email students retain contact history and retry contact recording with a stable request ID', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page);
  state.loans[0].days_overdue = 9; state.loans[0].due_date = '2026-01-01';
  const historical = { id: '76000000-0000-4000-8000-000000000001', loan_id: state.loans[0].id, actor_user_id: '72000000-0000-4000-8000-000000000003', actor_name: 'Earlier librarian', contacted_at: '2026-12-01T07:00:00Z', channel: 'email' };
  const contacts: Record<string, unknown>[] = [historical];
  const attempts: Record<string, unknown>[] = [];
  state.loans[0].latest_contact_at = historical.contacted_at; state.loans[0].latest_contact_by = historical.actor_name;
  await page.route(`${host}/rest/v1/rpc/staff_list_loan_contacts`, route => reply(route, contacts));
  await page.route(`${host}/rest/v1/rpc/staff_record_student_contact`, route => {
    attempts.push(route.request().postDataJSON() as Record<string, unknown>);
    if (attempts.length === 1) return reply(route, { code: 'FIXTURE_UNAVAILABLE' }, 503);
    const contact = { ...historical, id: `76000000-0000-4000-8000-${String(contacts.length + 1).padStart(12, '0')}`, actor_name: 'Synthetic librarian', contacted_at: '2026-12-05T07:00:00Z', channel: String(attempts.at(-1)?.p_channel) };
    contacts.push(contact); state.loans[0].latest_contact_at = contact.contacted_at; state.loans[0].latest_contact_by = contact.actor_name;
    return reply(route, contact);
  });
  await page.goto('/staff');
  await page.getByText('Contact and follow-up history', { exact: true }).click();
  await expect(page.getByText('Earlier librarian', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Email student', exact: true })).toHaveCount(0);
  await expect(page.getByText('Students do not need an email address.', { exact: false })).toBeVisible();
  const method = page.getByRole('combobox', { name: 'Contact method', exact: true });
  await expect(method).toHaveValue('in_person');
  await page.getByRole('button', { name: 'Record contact', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load or record contact');
  expect(contacts).toHaveLength(1);
  await page.getByRole('button', { name: 'Record contact', exact: true }).click();
  await expect.poll(() => contacts.length).toBe(2);
  await expect(page.getByText('Synthetic librarian', { exact: false }).first()).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].p_request_id).toBe(attempts[1].p_request_id);
  expect(attempts[1].p_channel).toBe('in_person');
  await expect(page.locator('.loan-followup__content li').filter({ hasText: 'Synthetic librarian' })).toContainText('In person');
  await method.selectOption('school');
  await page.getByRole('button', { name: 'Record contact', exact: true }).click();
  await expect.poll(() => contacts.length).toBe(3);
  expect(attempts[2].p_channel).toBe('school');
  expect(attempts[2].p_request_id).not.toBe(attempts[1].p_request_id);
  await expect(page.locator('.loan-followup__content li').last()).toContainText('School');
});

test('library ID identifies the borrower when lending and finding a return', async ({ page, backend }) => {
  await backend.signIn('librarian');
  const state = await installDesk(page);
  await page.goto('/staff');
  const borrower = page.locator('.circulation-checkout').getByRole('combobox').first();
  await expect(borrower.locator(`option[value="${studentId}"]`)).toContainText('1234');
  await page.getByLabel('Find student by library ID or name', { exact: true }).fill('1234');
  await expect(borrower).toHaveValue(studentId);
  await page.getByRole('tab', { name: /Return a book/ }).click();
  const panel = page.getByRole('tabpanel');
  await panel.getByRole('searchbox').fill('5678');
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(panel.locator('.desk-return-row')).toHaveCount(1);
  await expect(panel.locator('.desk-return-row')).toContainText('Other learner');
  await expect(panel.locator('.desk-return-row')).toContainText('EVG-LOAN-02');
  await panel.getByRole('button', { name: 'Return book', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('5678');
  await expect(page.getByRole('dialog')).toContainText('EVG-LOAN-02');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.loanQueries.some(query => query.p_search === '5678')).toBe(true);
  expect(state.resolutions).toEqual([]);
});
