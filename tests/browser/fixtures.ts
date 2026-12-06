import { test as base, expect, type Page, type Route } from '@playwright/test';

export const fixtureBookId = '71000000-0000-4000-8000-000000000001';
const personIds = {
  learner: '72000000-0000-4000-8000-000000000001',
  other: '72000000-0000-4000-8000-000000000002',
  librarian: '72000000-0000-4000-8000-000000000003',
  administrator: '72000000-0000-4000-8000-000000000004',
  registered: '72000000-0000-4000-8000-000000000005',
};
export type FixtureIdentity = keyof typeof personIds;
export const fixtureStudentCode = { learner: '1234', other: '5678', registered: '6789' } as const;
export type FixtureStudent = {
  user_id: string; student_code: string; display_name: string; school: string; class_name: string;
  email: null; preferred_language: string; created_at: string; registered: boolean; eligible: boolean; pin_enabled: boolean;
  currently_reading_count: number; finished_count: number; active_loan_count: number; overdue_loan_count: number;
};
type Reading = { book_id: string; status: string; reflection: string | null; updated_at: string };
const book = {
  id: fixtureBookId, title_en: 'A Small Discovery', title_vi: 'Một khám phá nhỏ', author: 'EVG Test Author',
  language: 'bilingual', topic: 'nature', description_en: 'A synthetic release-check book.',
  description_vi: 'Sách giả lập dùng để kiểm tra.', cover_url: '', created_at: '2026-01-01T00:00:00Z',
};
const fixtureHost = 'https://release-check.supabase.co';

function user(identity: FixtureIdentity) {
  const student = identity === 'learner' || identity === 'other' || identity === 'registered';
  return {
    id: personIds[identity], aud: 'authenticated', role: 'authenticated', email: student ? `student-${fixtureStudentCode[identity]}@students.heal.invalid` : `${identity}@example.invalid`,
    email_confirmed_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z',
    app_metadata: { provider: 'email', providers: ['email'], ...(student ? { account_kind: 'student', student_session_version: 1 } : {}) },
    user_metadata: { display_name: `Synthetic ${identity}`, preferred_language: 'en', ...(student ? { student_code: fixtureStudentCode[identity] } : {}) }, identities: [],
  };
}
function session(identity: FixtureIdentity) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: personIds[identity], role: 'authenticated', app_metadata: user(identity).app_metadata, exp: 4102444800 })}.synthetic-signature`;
  return { access_token: accessToken, refresh_token: `synthetic-${identity}`, expires_at: 4102444800, expires_in: 3600, token_type: 'bearer', user: user(identity) };
}
function requestIdentity(route: Route): FixtureIdentity | null {
  const auth = route.request().headers().authorization ?? '';
  return (Object.keys(personIds) as FixtureIdentity[]).find(identity => auth === `Bearer ${session(identity).access_token}`) ?? null;
}

export class ReleaseBackend {
  reading = new Map<FixtureIdentity, Reading[]>();
  interests = new Map<FixtureIdentity, string[]>();
  failNextReadingSave = false;
  failCatalogue = false;
  unexpectedRequests: string[] = [];
  accessCalls: Record<string, unknown>[] = [];
  studentPins = new Map([['1234', '2468'], ['5678', '2468']]);
  students: FixtureStudent[] = [];
  private registrationRequests = new Map<string, { input: string; student: FixtureStudent }>();

  constructor(private page: Page) {}

  async install() {
    // All synthetic API calls are intercepted; no live account or student data is used.
    await this.page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === 'http://127.0.0.1:4179') return route.continue();
      if (url.origin === fixtureHost) return this.handle(route, url);
      // Remote covers/media are intentionally unnecessary for functional tests.
      if (route.request().resourceType() === 'image') return route.abort('blockedbyclient');
      this.unexpectedRequests.push(`${route.request().method()} ${url.origin}${url.pathname}`);
      return route.abort('blockedbyclient');
    });
  }

  async signIn(identity: FixtureIdentity = 'learner') {
    if (identity === 'learner' || identity === 'other' || identity === 'registered') {
      await this.page.goto('/sign-in?mode=student&next=/learning');
      await this.page.getByLabel(/^(?:Student|Library) ID$/).fill(fixtureStudentCode[identity]);
      await this.page.getByLabel(/PIN/).fill(this.studentPins.get(fixtureStudentCode[identity]) ?? '2468');
      await this.page.locator('form').getByRole('button', { name: 'Open My reading', exact: true }).click();
      await expect(this.page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
      return;
    }
    await this.page.goto('/sign-in?mode=staff&next=/learning');
    await this.page.getByLabel('Email address', { exact: true }).fill(`${identity}@example.invalid`);
    await this.page.getByLabel('Password', { exact: true }).fill('synthetic-passphrase-only');
    await this.page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(this.page).toHaveURL(/\/learning$/);
    await expect(this.page.getByRole('heading', { name: 'My reading', exact: true })).toBeVisible();
  }

  private async handle(route: Route, url: URL) {
    const method = route.request().method();
    const identity = requestIdentity(route);
    const reply = (data: unknown, status = 200, headers: Record<string, string> = {}) => route.fulfill({
      status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', ...headers }, body: status === 204 ? undefined : JSON.stringify(data),
    });
    if (method === 'OPTIONS') return reply({}, 200, { 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE' });
    if (url.pathname === '/functions/v1/library-access') {
      const input = route.request().postDataJSON() as Record<string, unknown>;
      this.accessCalls.push(input);
      if (input.action === 'student_login') {
        const next = (Object.keys(fixtureStudentCode) as (keyof typeof fixtureStudentCode)[]).find(value => fixtureStudentCode[value] === input.student_code);
        return next && this.studentPins.get(String(input.student_code)) === input.pin
          ? reply({ session: session(next) }) : reply({ error: 'Student ID or PIN was not recognised.' }, 401);
      }
      if (identity !== 'librarian' && identity !== 'administrator') return reply({ error: 'Staff access required.' }, 403);
      if (input.action === 'register_student') {
        const requestId = String(input.request_id);
        const snapshot = JSON.stringify([input.name, input.school, input.class_name, input.pin]);
        const previous = this.registrationRequests.get(requestId);
        if (previous) return previous.input === snapshot ? reply({ student: previous.student }) : reply({ error: 'Registration request conflicts with an existing student.' }, 409);
        const index = this.registrationRequests.size;
        const student: FixtureStudent = { user_id: `72000000-0000-4000-8000-${String(5 + index).padStart(12, '0')}`, student_code: String(6789 + index), display_name: String(input.name), school: String(input.school), class_name: String(input.class_name), email: null, preferred_language: 'en', created_at: '2026-12-05T00:00:00Z', registered: true, eligible: true, pin_enabled: true, currently_reading_count: 0, finished_count: 0, active_loan_count: 0, overdue_loan_count: 0 };
        this.students.push(student); this.studentPins.set(student.student_code, String(input.pin));
        this.registrationRequests.set(requestId, { input: snapshot, student });
        return reply({ student });
      }
      if (input.action === 'reset_student_pin') {
        const student = this.students.find(value => value.user_id === input.user_id);
        const known = (Object.keys(fixtureStudentCode) as (keyof typeof fixtureStudentCode)[]).find(value => personIds[value] === input.user_id);
        const code = student?.student_code ?? (known ? fixtureStudentCode[known] : null);
        if (!code) return reply({ error: 'Student was not found.' }, 400);
        this.studentPins.set(code, String(input.pin)); return reply({ ok: true });
      }
      if (input.action === 'invite_staff') return identity === 'administrator'
        ? reply({ activation_link: 'https://release-check.supabase.co/auth/v1/verify?token=synthetic-activation&type=invite' })
        : reply({ error: 'Administrator access required.' }, 403);
      return reply({ error: 'Unsupported action.' }, 400);
    }
    if (url.pathname === '/auth/v1/token') {
      const input = route.request().postDataJSON() as { email?: string };
      const next = (['librarian', 'administrator'] as const).find(value => `${value}@example.invalid` === input.email);
      return next ? reply(session(next)) : reply({ error: 'invalid_grant', error_description: 'Invalid credentials' }, 400);
    }
    if (url.pathname === '/auth/v1/user') return identity ? reply(user(identity)) : reply({ msg: 'Not signed in' }, 401);
    if (url.pathname === '/auth/v1/logout') return reply(null, 204);
    if (url.pathname === '/auth/v1/recover' || url.pathname === '/auth/v1/otp' || url.pathname === '/auth/v1/resend') return reply({});
    const table = url.pathname.replace('/rest/v1/', '');
    if (['rpc/list_published_learning_projects', 'rpc/list_my_learning_projects', 'rpc/staff_list_learning_projects', 'rpc/staff_list_learning_comments'].includes(table)) return reply([]);
    if (table === 'books' || table === 'rpc/search_books') {
      if (this.failCatalogue) return reply({ code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic unavailable response' }, 400);
      const search = table === 'rpc/search_books' ? String((route.request().postDataJSON() as { p_query?: string }).p_query ?? '').toLowerCase() : '';
      const found = !search || 'a small discovery một khám phá nhỏ'.includes(search);
      const excluded = url.searchParams.get('id') === `neq.${fixtureBookId}`;
      const matchesTopic = !url.searchParams.has('topic') || url.searchParams.get('topic') === `eq.${book.topic}`;
      const rows = found && !excluded && matchesTopic ? [book] : [];
      if (url.searchParams.get('id')?.startsWith('eq.')) return reply(url.searchParams.get('id') === `eq.${fixtureBookId}` ? rows[0] ?? null : null);
      return reply(rows, 200, { 'content-range': rows.length ? `0-0/${rows.length}` : '*/0' });
    }
    if (table === 'book_availability') return reply([{ book_id: fixtureBookId, total_copies: 1, available_copies: 1 }]);
    if (table === 'staff_members') {
      const role = identity === 'librarian' || identity === 'administrator' ? identity : null;
      return reply(role && identity ? { user_id: personIds[identity], role } : null);
    }
    if (table === 'reading_records') {
      if (!identity) return reply({ code: '42501', message: 'Not authorised' }, 403);
      if (method === 'POST') {
        if (this.failNextReadingSave) { this.failNextReadingSave = false; return reply({ code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic unavailable response' }, 400); }
        const input = route.request().postDataJSON() as Reading & { user_id: string };
        if (input.user_id !== personIds[identity]) return reply({ code: '42501', message: 'Not authorised' }, 403);
        const value = { book_id: input.book_id, status: input.status, reflection: input.reflection, updated_at: '2026-11-01T01:00:00Z' };
        const records = this.reading.get(identity) ?? [];
        this.reading.set(identity, [...records.filter(record => record.book_id !== value.book_id), value]);
        return reply(value, 201);
      }
      if (url.searchParams.get('user_id') !== `eq.${personIds[identity]}`) return reply({ code: '42501', message: 'Not authorised' }, 403);
      const records = this.reading.get(identity) ?? [];
      if (url.searchParams.has('book_id')) return reply(records.find(value => `eq.${value.book_id}` === url.searchParams.get('book_id')) ?? null);
      return reply(records);
    }
    if (table === 'learner_interests') return reply(identity ? (this.interests.get(identity) ?? []).map(topic => ({ topic })) : [], identity ? 200 : 403);
    if (table === 'rpc/replace_my_interests') {
      if (!identity) return reply({ code: '42501' }, 403);
      const { p_topics } = route.request().postDataJSON() as { p_topics: string[] };
      this.interests.set(identity, p_topics);
      return reply(p_topics.map(topic => ({ topic })));
    }
    if (table === 'circulation_policy') return reply({ enabled: false, timezone: 'Asia/Ho_Chi_Minh', max_active_loans: 3 });
    if (table === 'rpc/list_my_loans') return reply([]);
    if (table === 'loans' || table === 'book_copies' || table === 'circulation_borrowers') return reply([]);
    if (table === 'rpc/staff_access_status') return reply({ current_user_email: identity ? user(identity).email : null, current_staff_role: identity === 'librarian' || identity === 'administrator' ? identity : null, has_administrator: true, can_claim_initial_admin: false });
    if (table === 'rpc/list_staff_members') return identity === 'administrator' ? reply((['administrator', 'librarian'] as const).map(role => ({ user_id: personIds[role], email: user(role).email, role, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', granted_by: null, granted_by_email: null }))) : reply({ code: '42501', message: 'Administrator only' }, 403);
    if (table === 'rpc/list_staff_directory') return identity === 'librarian' || identity === 'administrator' ? reply((['administrator', 'librarian'] as const).map(role => ({ user_id: personIds[role], display_name: `Synthetic ${role}`, email: user(role).email, role }))) : reply({ code: '42501' }, 403);
    if (table === 'rpc/staff_list_students') {
      if (identity !== 'librarian' && identity !== 'administrator') return reply({ code: '42501' }, 403);
      const input = route.request().postDataJSON() as { p_search?: string; p_filter?: string; p_page?: number; p_page_size?: number };
      const query = (input.p_search ?? '').toLowerCase();
      const matches = this.students.filter(student => `${student.student_code} ${student.display_name} ${student.school} ${student.class_name}`.toLowerCase().includes(query)
        && (input.p_filter !== 'eligible' || student.eligible) && (input.p_filter !== 'removed' || !student.eligible));
      const page = input.p_page ?? 1, size = input.p_page_size ?? 25;
      return reply({ items: matches.slice((page - 1) * size, page * size), total: matches.length, page, page_size: size });
    }
    if (table === 'rpc/staff_get_student') {
      if (identity !== 'librarian' && identity !== 'administrator') return reply({ code: '42501' }, 403);
      const input = route.request().postDataJSON() as { p_user_id: string };
      return reply(this.students.find(value => value.user_id === input.p_user_id) ?? null);
    }
    if (table === 'rpc/update_library_student') {
      if (identity !== 'librarian' && identity !== 'administrator') return reply({ code: '42501' }, 403);
      const input = route.request().postDataJSON() as { p_user_id: string; p_name: string; p_school: string; p_class_name: string };
      const student = this.students.find(value => value.user_id === input.p_user_id);
      if (!student) return reply({ code: 'P0002' }, 400);
      Object.assign(student, { display_name: input.p_name, school: input.p_school, class_name: input.p_class_name }); return reply(student);
    }
    if (table.startsWith('rpc/staff_')) {
      if (identity !== 'librarian' && identity !== 'administrator') return reply({ code: '42501', message: 'Staff only' }, 403);
      if (table === 'rpc/staff_alert_count') return reply(0);
      if (table === 'rpc/staff_dashboard_stats') return reply({
        timezone: 'Asia/Ho_Chi_Minh', as_of_date: '2026-11-01', loan_health: { active: 0, borrowers: 0, overdue: 0, due_soon: 0, followup: 0 },
        ageing: { days_1_7: 0, days_8_14: 0, days_15_plus: 0 }, reading: { students_reading: 1, finished: 0 },
        inventory: { available: 1, borrowed: 0, damaged: 0, lost: 0 },
        trends: [{ week: '2026-10-26', checkouts: 0, returns: 0 }], popular: [],
      });
      return reply({ items: [], total: 0, page: 1, page_size: 25 });
    }
    this.unexpectedRequests.push(`${method} ${url.pathname}`);
    return reply({ code: 'UNHANDLED_RELEASE_FIXTURE', message: 'Unexpected request in release fixture' }, 501);
  }
}

export const test = base.extend<{ backend: ReleaseBackend }>({
  backend: [async ({ page }, use) => {
    const backend = new ReleaseBackend(page);
    await backend.install();
    await use(backend);
    expect(backend.unexpectedRequests, 'No unexpected API calls or outbound requests').toEqual([]);
  }, { auto: true }],
});
export { expect };
