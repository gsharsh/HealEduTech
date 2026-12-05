import { test, expect } from './fixtures';

test('a pending sign-in locks auth modes and respects the decision to keep browsing', async ({ page }) => {
  let releaseRequest!: () => void;
  const gate = new Promise<void>(resolve => { releaseRequest = resolve; });
  let started = false;
  await page.route('**/auth/v1/token**', async route => {
    started = true;
    await gate;
    await route.fallback();
  });
  try {
    await page.goto('/sign-in?mode=staff&next=/learning');
    await page.getByLabel('Email address', { exact: true }).fill('librarian@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill('synthetic-passphrase-only');
    await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect.poll(() => started).toBe(true);
    await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: /Forgot.*password/i })).toBeDisabled();
    await expect(page.locator('.auth-links button').last()).toBeDisabled();
    await expect(page.locator('.account-tabs button')).toHaveCount(1);
    await expect(page.locator('.account-tabs button')).toBeDisabled();
    await page.locator('.auth-card-footer__links a').click();
    await expect(page).toHaveURL('/library');
    releaseRequest();
    // The successful session is allowed to complete, but its departed form
    // must not send the reader away from their newly chosen destination.
    await expect(page.locator('.evg-account-link')).toHaveText('Account');
    await expect(page).toHaveURL('/library');
    await expect(page.getByRole('heading', { name: 'Find a little wonder.', exact: true })).toBeVisible();
  } finally {
    releaseRequest();
  }
});

test('staff sign-in focuses invalid email and offers no public registration', async ({ page }) => {
  await page.goto('/sign-in?mode=staff');
  await expect(page.getByRole('button', { name: /Create account|Register/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Create account|Register/i })).toHaveCount(0);
  await page.locator('#auth-email').fill('invalid-address');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-passphrase-only');
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('#auth-email')).toBeFocused();
  await expect(page.locator('#auth-email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('synthetic-passphrase-only');
  await page.locator('#auth-email').fill('librarian@example.invalid');
  await expect(page.locator('#auth-email')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('unconfirmed staff email recovery never exposes public account creation', async ({ page }) => {
  await page.route('**/auth/v1/token**', route => route.fulfill({ status: 400, json: { error_code: 'email_not_confirmed', message: 'Email not confirmed' } }));
  await page.goto('/sign-in?mode=staff');
  await page.getByLabel('Email address', { exact: true }).fill('pending-staff@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-passphrase-only');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Confirm your email first');
  await expect(page.getByRole('button', { name: 'Resend confirmation email', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Create account|Register/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Use an email link instead', exact: true }).click();
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Check your email.', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Change email / go back', exact: true }).click();
  await expect(page.getByLabel('Email address', { exact: true })).toHaveValue('pending-staff@example.invalid');
  await expect(page.getByRole('button', { name: /Create account|Register/i })).toHaveCount(0);
  await expect(page.locator('#display-name, #confirm-password')).toHaveCount(0);
});

test('an approved staff activation session can set a password and then signs out', async ({ page, backend }) => {
  await page.goto('/sign-in?mode=activate');
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toHaveCount(0);
  await backend.signIn('librarian');
  const changes: Record<string, unknown>[] = [];
  await page.route('**/auth/v1/user', route => {
    if (route.request().method() === 'PUT') changes.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fallback();
  });
  await page.goto('/sign-in?mode=activate');
  await expect(page.getByRole('heading', { name: 'Choose a new password.', exact: true })).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('new-synthetic-staff-passphrase');
  await page.getByLabel('Confirm password', { exact: true }).fill('new-synthetic-staff-passphrase');
  await page.getByRole('button', { name: 'Update password', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Your password was updated. Please sign in');
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ password: 'new-synthetic-staff-passphrase' });
  await expect.poll(() => new URL(page.url()).searchParams.get('mode')).not.toBe('activate');
  await page.reload();
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update password', exact: true })).toHaveCount(0);
  await page.goto('/staff');
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toBeVisible();
});

test('a valid student Auth session cannot enter through staff email sign-in', async ({ page, backend }) => {
  const loginResponse = page.waitForResponse(response => response.url().includes('/functions/v1/library-access') && response.request().method() === 'POST');
  await backend.signIn('learner');
  const { session } = await (await loginResponse).json() as { session: Record<string, unknown> };
  await page.getByRole('button', { name: /^Sign out(?: of this tab)?$/ }).click();
  await page.route('**/auth/v1/token**', route => route.fulfill({ json: session }));
  await page.goto('/sign-in?mode=staff&next=/staff');
  await page.getByLabel('Email address', { exact: true }).fill('old-learner@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-passphrase-only');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('approved library staff');
  await expect(page).toHaveURL('/sign-in?mode=staff&next=/staff');
  await page.goto('/staff');
  await expect(page.getByRole('heading', { name: 'Sign in to continue', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Lend a book/ })).toHaveCount(0);
});
