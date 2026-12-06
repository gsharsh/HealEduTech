import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createLibraryBackend } from '../supabase/functions/library-access/backend.ts';

const id = '70000000-0000-4000-8000-000000000001';
const sessionId = '70000000-0000-4000-8000-000000000002';
const origin = 'https://heal-edu-tech.vercel.app';
const data = <T>(value: T) => ({ data: value, error: null });

function fixture() {
  const calls: { name: string; args: unknown }[] = [];
  const student = { user_id: id, student_code: '1234', display_name: 'Lan', school: 'School', class_name: '5A', eligible: true, pin_enabled: true, session_version: 2 };
  let existing: Record<string, unknown> | null = null;
  const admin = {
    rpc: async (name: string, args: unknown) => {
      calls.push({ name: `service:${name}`, args });
      if (name === 'student_access_login') return data({ ok: true, user_id: id, session_version: 2 });
      return data({ ok: true });
    },
    auth: { admin: {
      getUserById: async () => data({ user: existing ?? { id, email: 'internal@students.heal.invalid' } }),
      createUser: async (args: Record<string, unknown>) => { calls.push({ name: 'createUser', args }); existing = { ...args }; return data({ user: existing }); },
      updateUserById: async (_id: string, args: unknown) => { calls.push({ name: 'updateUser', args }); return data({ user: { id } }); },
      generateLink: async (args: { type: string; options?: { redirectTo: string } }) => {
        calls.push({ name: 'generateLink', args });
        return data({ user: { id }, properties: { hashed_token: 'one-use-token', action_link: 'https://auth.example/activate', redirect_to: args.options?.redirectTo } });
      },
    } },
  };
  const caller = { rpc: async (name: string, args: unknown) => { calls.push({ name: `caller:${name}`, args }); return data(student); } };
  const session = { access_token: `header.${Buffer.from(JSON.stringify({ sub: id, session_id: sessionId })).toString('base64url')}.signature`, refresh_token: 'refresh-token' };
  const publicAuth = { auth: { verifyOtp: async (args: unknown) => { calls.push({ name: 'verifyOtp', args }); return data({ session }); } } };
  const backend = createLibraryBackend(admin as unknown as SupabaseClient, () => caller as unknown as SupabaseClient, () => publicAuth as unknown as SupabaseClient, origin);
  return { admin, caller, publicAuth, backend, calls, student, setExisting(user: Record<string, unknown> | null) { existing = user; } };
}

test('PIN login authorizes the specific Auth session before returning any tokens', async () => {
  const f = fixture();
  await f.backend.studentLogin('1234', '0042');
  assert.deepEqual(f.calls.map(c => c.name), ['service:student_access_login', 'generateLink', 'verifyOtp', 'service:authorize_student_session']);
  assert.deepEqual(f.calls.at(-1)?.args, { p_user_id: id, p_session_version: 2, p_session_id: sessionId });
  assert.deepEqual(f.calls.find(c => c.name === 'verifyOtp')?.args, { token_hash: 'one-use-token', type: 'magiclink' });
});

test('wrong PIN never generates a magic link or a Supabase session', async () => {
  const f = fixture();
  f.admin.rpc = async (name, args) => { f.calls.push({ name, args }); return data({ ok: false }) as never; };
  assert.equal(await f.backend.studentLogin('1234', '0000'), null);
  assert.deepEqual(f.calls.map(c => c.name), ['student_access_login']);
});

test('a PIN reset racing login prevents returning the newly minted session', async () => {
  const f = fixture();
  const original = f.admin.rpc;
  f.admin.rpc = async (name, args) => name === 'authorize_student_session' ? { data: null, error: { code: '42501' } } as never : original(name, args);
  await assert.rejects(() => f.backend.studentLogin('1234', '0042'));
});

test('PIN reset first revokes database sessions and then rotates the hidden Auth password', async () => {
  const f = fixture();
  await f.backend.resetStudentPin('staff-token', id, '0042');
  assert.deepEqual(f.calls.map(c => c.name), ['caller:reset_library_student_pin', 'updateUser']);
  const update = f.calls.at(-1)?.args as { password: string; app_metadata: { account_kind: string; student_session_version: number } };
  assert.ok(update.password.length > 60);
  assert.ok(Buffer.byteLength(update.password) <= 72);
  assert.equal(update.app_metadata.account_kind, 'student');
  assert.equal(update.app_metadata.student_session_version, 2);
  assert.doesNotMatch(JSON.stringify(update), /0042/);
});

test('registration retry cannot attach to another staff member’s internal Auth identity', async () => {
  const f = fixture();
  f.setExisting({ id, app_metadata: { account_kind: 'student', registration_request_id: id, registered_by: 'someone-else' } });
  await assert.rejects(() => f.backend.registerStudent('token', { id: 'staff', role: 'librarian' }, { name: 'Lan', school: 'School', class_name: '5A', pin: '0042', request_id: id }));
  assert.deepEqual(f.calls, []);
});

test('identical registration retries reuse the Auth UUID and do not create another account', async () => {
  const f = fixture();
  f.setExisting({ id, app_metadata: { account_kind: 'student', registration_request_id: id, registered_by: 'staff' } });
  const student = await f.backend.registerStudent('token', { id: 'staff', role: 'librarian' }, { name: 'Lan', school: 'School', class_name: '5A', pin: '0042', request_id: id });
  assert.equal(student.student_code, '1234');
  assert.deepEqual(f.calls.map(c => c.name), ['caller:register_library_student', 'updateUser']);
});

test('new student registration creates a hidden identity without storing its PIN in Auth metadata', async () => {
  const f = fixture();
  f.admin.auth.admin.getUserById = async () => data({ user: null }) as never;
  const student = await f.backend.registerStudent('token', { id: 'staff', role: 'librarian' }, { name: 'Lan', school: 'School', class_name: '5A', pin: '0042', request_id: id });
  assert.equal(student.user_id, id);
  assert.deepEqual(f.calls.map(call => call.name), ['createUser', 'caller:register_library_student', 'updateUser']);
  const created = f.calls[0].args as { id: string; email: string; password: string; app_metadata: Record<string, unknown> };
  assert.equal(created.id, id);
  assert.equal(created.email, `student-${id}@students.heal.invalid`);
  assert.ok(created.password.length > 60);
  assert.ok(Buffer.byteLength(created.password) <= 72);
  assert.equal(created.app_metadata.registered_by, 'staff');
  assert.doesNotMatch(JSON.stringify(created), /0042|pin_hash/);
});

test('staff invite uses the administrator RPC and refuses registered student identities', async () => {
  const f = fixture();
  f.admin.rpc = async () => data({ user_id: id, is_student: true }) as never;
  await assert.rejects(() => f.backend.inviteStaff('admin-token', 'lan@example.org', 'librarian', { id: 'staff', role: 'administrator' }), /Student records/);
  assert.deepEqual(f.calls, []);
});

test('new staff invitation is created without delivering mail and grants through the caller token', async () => {
  const f = fixture();
  f.admin.rpc = async () => data(null) as never;
  const link = await f.backend.inviteStaff('admin-token', 'staff@example.org', 'librarian', { id: 'staff', role: 'administrator' });
  assert.equal(link, 'https://auth.example/activate');
  assert.deepEqual(f.calls.map(c => c.name), ['generateLink', 'updateUser', 'caller:set_staff_access']);
  assert.deepEqual(f.calls[0].args, { type: 'invite', email: 'staff@example.org', options: { redirectTo: `${origin}/sign-in?mode=activate` } });
});

test('invitations never expose recovery links for existing activated staff or other people', async () => {
  const f = fixture();
  for (const target of [{ user_id: id }, { user_id: id, pending_invitation: true, invited_by: 'other-admin' }]) {
    f.admin.rpc = async () => data(target) as never;
    await assert.rejects(() => f.backend.inviteStaff('token', 'staff@example.org', 'librarian', { id: 'staff', role: 'administrator' }), /already has an account/);
  }
  assert.deepEqual(f.calls, []);
});

test('the same administrator may retry their own never-activated invitation', async () => {
  const f = fixture();
  f.admin.rpc = async () => data({ user_id: id, pending_invitation: true, invited_by: 'staff' }) as never;
  await f.backend.inviteStaff('token', 'staff@example.org', 'librarian', { id: 'staff', role: 'administrator' });
  assert.deepEqual(f.calls.map(c => c.name), ['generateLink', 'caller:set_staff_access']);
  assert.equal((f.calls[0].args as { type: string }).type, 'recovery');
});
