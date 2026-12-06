import { test, expect, fixtureBookId } from './fixtures';

async function openStudentEntry(page: import('@playwright/test').Page) {
  await page.goto('/learning');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Library ID', { exact: true })).toBeVisible();
  await expect(page.getByLabel('4-digit PIN', { exact: true })).toHaveAttribute('type', 'password');
}

test('students use ID and PIN from My reading while staff sign-in offers no signup', async ({ page, backend }, testInfo) => {
  await openStudentEntry(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.screenshot({ path: testInfo.outputPath('fixture-student-id-pin.png'), fullPage: true });
  await expect(page.getByLabel('Email address', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Create account|Register/i })).toHaveCount(0);
  await page.goto('/');
  const staffLink = page.getByRole('contentinfo').getByRole('link', { name: 'Staff sign-in', exact: true });
  await staffLink.click();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Create account|Register/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Create account|Register/i })).toHaveCount(0);
  expect(backend.accessCalls).toEqual([]);
});

test('student credentials stay out of URLs, storage, logs and signed-in account copy', async ({ page, backend }) => {
  const logs: string[] = [];
  const directoryRequests: string[] = [];
  page.on('request', request => { if (request.url().includes('/rpc/list_staff_directory')) directoryRequests.push(request.url()); });
  page.on('console', message => logs.push(message.text()));
  backend.reading.set('learner', [{ book_id: fixtureBookId, status: 'finished', reflection: 'Only the first student can read this note.', updated_at: '2026-12-05T00:00:00Z' }]);
  await backend.signIn('learner');
  await expect(page.locator('.reading-reflection').filter({ hasText: 'Only the first student can read this note.' })).toBeVisible();
  expect(backend.accessCalls).toEqual([{ action: 'student_login', student_code: '1234', pin: '2468' }]);
  expect(page.url()).not.toMatch(/1234|2468|pin=/i);
  const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(storage).not.toMatch(/"pin"|2468|synthetic-passphrase-only/);
  await page.reload();
  await expect(page.locator('.reading-reflection').filter({ hasText: 'Only the first student can read this note.' })).toBeVisible();
  await page.goto('/account');
  await expect(page.getByText(/@students\.heal\.invalid/)).toHaveCount(0);
  await expect(page.getByLabel('Email address', { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL('/learning');
  await expect(page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Staff directory', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Reset password|Invite staff/i })).toHaveCount(0);
  await page.goto('/sign-in?next=/learning');
  await expect(page.getByText(/@students\.heal\.invalid/)).toHaveCount(0);
  await page.goto('/sign-in?mode=activate');
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toHaveCount(0);
  expect(logs.join('\n')).not.toContain('2468');
  expect(directoryRequests).toEqual([]);
});

test('wrong student credentials give one generic error and explicit retry succeeds', async ({ page, backend }) => {
  await openStudentEntry(page);
  const code = page.getByLabel('Library ID', { exact: true });
  const pin = page.getByLabel('4-digit PIN', { exact: true });
  await code.fill('1234'); await pin.fill('0000');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  const error = page.getByRole('alert');
  await expect(error).toBeVisible();
  const knownError = await error.innerText();
  await code.fill('9999'); await pin.fill('0000');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(error).toHaveText(knownError);
  expect(backend.accessCalls).toHaveLength(2);
  await code.fill('1234'); await pin.fill('2468');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(page).toHaveURL('/learning');
  await expect(page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
  expect(backend.accessCalls).toHaveLength(3);
});

test('staff registration preserves a failed draft and creates separate students with separate request IDs', async ({ page, backend }, testInfo) => {
  await backend.signIn('librarian');
  await page.goto('/staff/students');
  const attempts: Record<string, unknown>[] = [];
  let fail = true;
  await page.route('**/functions/v1/library-access', route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body.action !== 'register_student') return route.fallback();
    attempts.push(body);
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'Library access is temporarily unavailable. Please try again.' } }); }
    return route.fallback();
  });
  await page.getByRole('button', { name: 'Register student', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('First registered student');
  await page.getByLabel('School', { exact: true }).fill('Synthetic Primary School');
  await page.getByLabel('Class', { exact: true }).fill('4A');
  await page.getByLabel('4-digit PIN', { exact: true }).fill('1357');
  await page.evaluate(async () => {
    await document.fonts.ready;
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page.screenshot({ path: testInfo.outputPath('fixture-staff-student-registration.png'), fullPage: true });
  await page.getByRole('button', { name: 'Create student account', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('First registered student');
  await expect(page.getByLabel('School', { exact: true })).toHaveValue('Synthetic Primary School');
  await page.getByRole('button', { name: 'Create student account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Student registered', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Student registered', exact: true }) })).toContainText('6789');
  const first = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'First registered student', exact: true }) });
  await expect(first).toContainText('Synthetic Primary School');
  await expect(first).toContainText('4A');
  await page.getByRole('button', { name: 'Register student', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Second registered student');
  await page.getByLabel('School', { exact: true }).fill('Synthetic Primary School');
  await page.getByLabel('Class', { exact: true }).fill('4B');
  await page.getByLabel('4-digit PIN', { exact: true }).fill('8642');
  await page.getByRole('button', { name: 'Create student account', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Second registered student', exact: true })).toBeVisible();
  expect(attempts).toHaveLength(3);
  expect(attempts[0].request_id).toBe(attempts[1].request_id);
  expect(attempts[2].request_id).not.toBe(attempts[1].request_id);
  expect(backend.students.map(student => student.student_code)).toEqual(['6789', '6790']);
  await page.reload();
  await expect(page.getByRole('link', { name: 'First registered student', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Student registered', exact: true })).toHaveCount(0);
  await expect(page.getByText(/PIN: 1357|PIN: 8642/)).toHaveCount(0);
});

test('a librarian edits student details and resets PIN without changing reading or loan identity', async ({ page, backend }) => {
  const userId = '72000000-0000-4000-8000-000000000001';
  backend.students.push({ user_id: userId, student_code: '1234', display_name: 'Synthetic learner', school: 'Original School', class_name: '4A', email: null, preferred_language: 'en', created_at: '2026-01-01T00:00:00Z', registered: true, eligible: true, pin_enabled: true, currently_reading_count: 0, finished_count: 1, active_loan_count: 1, overdue_loan_count: 0 });
  backend.reading.set('learner', [{ book_id: fixtureBookId, status: 'finished', reflection: 'This student keeps the same private reading note.', updated_at: '2026-01-01T00:00:00Z' }]);
  await page.route('**/rest/v1/rpc/list_my_loans', route => {
    const token = (route.request().headers().authorization ?? '').split(' ')[1];
    const claims = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { sub: string } : null;
    return route.fulfill({ json: claims?.sub === userId ? [{ id: '74000000-0000-4000-8000-000000000001', borrower_user_id: userId, copy_id: '73000000-0000-4000-8000-000000000001', checked_out_at: '2026-11-01T00:00:00Z', due_date: '2099-11-30', resolved_at: null, resolution: null, return_condition: null, book_copies: { inventory_code: 'EVG-PRESERVED-01', books: { title_en: 'Preserved borrowed book', title_vi: 'Sách đang mượn' } } }] : [] });
  });
  await backend.signIn('librarian');
  await page.goto(`/staff/students/${userId}`);
  await expect(page.getByRole('heading', { name: 'Synthetic learner', exact: true })).toBeVisible();
  let failEdit = true;
  await page.route('**/rest/v1/rpc/update_library_student', route => {
    if (failEdit) { failEdit = false; return route.fulfill({ status: 503, json: { code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic unavailable response' } }); }
    return route.fallback();
  });
  await page.getByLabel('Name', { exact: true }).fill('Updated learner name');
  await page.getByLabel('School', { exact: true }).fill('Updated School');
  await page.getByLabel('Class', { exact: true }).fill('5B');
  await page.getByRole('button', { name: 'Save student details', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Updated learner name');
  await expect(page.getByLabel('School', { exact: true })).toHaveValue('Updated School');
  await page.getByRole('button', { name: 'Save student details', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Updated learner name', exact: true })).toBeVisible();
  expect(backend.students[0]).toMatchObject({ user_id: userId, student_code: '1234', school: 'Updated School', class_name: '5B' });
  await page.getByLabel('New 4-digit PIN', { exact: true }).fill('1357');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reset PIN', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'New PIN' })).toContainText('1357');
  await expect(page.getByLabel('New 4-digit PIN', { exact: true })).toHaveValue('');
  expect(backend.accessCalls.filter(call => call.action === 'reset_student_pin')).toEqual([{ action: 'reset_student_pin', user_id: userId, pin: '1357' }]);
  await page.goto('/account');
  await page.getByRole('button', { name: /^Sign out(?: of this tab)?$/ }).click();
  await page.goto('/sign-in?mode=student&next=/learning');
  await page.getByLabel('Library ID', { exact: true }).fill('1234');
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('4-digit PIN', { exact: true }).fill('1357');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
  await expect(page.locator('.reading-reflection').filter({ hasText: 'This student keeps the same private reading note.' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Preserved borrowed book' })).toBeVisible();
});

for (const role of ['librarian', 'administrator'] as const) {
  test(`Account shows the staff directory and limits invitations for ${role}`, async ({ page, backend }) => {
    await backend.signIn(role);
    await page.goto('/account');
    await expect(page.getByRole('heading', { name: 'Staff directory', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    const directory = page.locator('.staff-access-panel');
    await expect(directory).toContainText('librarian@example.invalid');
    await expect(directory).toContainText('administrator@example.invalid');
    await expect(directory.getByRole('row').filter({ hasText: 'librarian@example.invalid' }).getByRole('cell').nth(1)).toHaveText('librarian');
    await expect(directory.getByRole('row').filter({ hasText: 'administrator@example.invalid' }).getByRole('cell').nth(1)).toHaveText('administrator');
    if (role === 'librarian') {
      await expect(page.getByRole('button', { name: 'Invite new staff', exact: true })).toHaveCount(0);
      return;
    }
    const permissions = page.locator('.staff-access-panel');
    await permissions.getByLabel('Account email', { exact: true }).fill('new-colleague@example.invalid');
    await permissions.getByRole('combobox', { name: 'Role', exact: true }).selectOption('librarian');
    await permissions.getByRole('button', { name: 'Invite new staff', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review staff invitation', exact: true });
    await expect(review).toContainText('new-colleague@example.invalid');
    await review.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(backend.accessCalls.filter(call => call.action === 'invite_staff')).toEqual([]);
    await permissions.getByRole('button', { name: 'Invite new staff', exact: true }).click();
    await review.getByRole('button', { name: 'Confirm change', exact: true }).click();
    const activation = page.getByRole('textbox', { name: 'Activation link (copy and share securely)', exact: true });
    await expect(activation).toHaveValue(/synthetic-activation/);
    await expect(activation).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Copy activation link', exact: true })).toBeVisible();
    expect(backend.accessCalls.filter(call => call.action === 'invite_staff')).toEqual([{ action: 'invite_staff', email: 'new-colleague@example.invalid', role: 'librarian' }]);
    const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(storage).not.toContain('synthetic-activation');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Staff directory', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Activation link (copy and share securely)', exact: true })).toHaveCount(0);
  });
}

test('student service failures preserve credentials and require an explicit retry', async ({ page, backend }) => {
  let fail = true;
  let attempts = 0;
  await page.route('**/functions/v1/library-access', route => {
    const body = route.request().postDataJSON() as { action: string };
    if (body.action !== 'student_login') return route.fallback();
    attempts++;
    if (fail) { fail = false; return route.fulfill({ status: 503, json: { error: 'Library access is temporarily unavailable.' } }); }
    return route.fallback();
  });
  await openStudentEntry(page);
  await page.getByLabel('Library ID', { exact: true }).fill('1234');
  await page.getByLabel('4-digit PIN', { exact: true }).fill('2468');
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
  await expect(page.getByLabel('Library ID', { exact: true })).toHaveValue('1234');
  await expect(page.getByLabel('4-digit PIN', { exact: true })).toHaveValue('2468');
  expect(attempts).toBe(1);
  await page.getByRole('button', { name: 'Open My reading', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
  expect(attempts).toBe(2);
  expect(backend.accessCalls).toHaveLength(1);
});
