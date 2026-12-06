import assert from 'node:assert/strict';
import test from 'node:test';
import { AccessError, createAccessHandler } from '../supabase/functions/library-access/handler.ts';
import type { AccessBackend } from '../supabase/functions/library-access/handler.ts';

const studentId = '70000000-0000-4000-8000-000000000001';
function fixture(role: 'librarian' | 'administrator' | null = null) {
  const calls: string[] = [];
  const backend: AccessBackend = {
    async staffActor(token) { calls.push('staff'); return token === 'approved' && role ? { id: 'staff', role } : null; },
    async registerStudent(_token, _actor, input) { calls.push('register'); return { user_id: input.request_id, student_code: '1234', display_name: input.name, school: input.school, class_name: input.class_name, eligible: true, pin_enabled: true }; },
    async resetStudentPin() { calls.push('reset'); },
    async studentLogin(code, pin) { calls.push('login'); return code === '1234' && pin === '0042' ? { access_token: 'student-token', refresh_token: 'refresh-token' } : null; },
    async inviteStaff() { calls.push('invite'); return 'https://example.org/one-use-invitation'; },
  };
  const handle = createAccessHandler(backend);
  const request = (body: unknown, token?: string, origin = 'https://heal-edu-tech.vercel.app') => handle(new Request('https://project.supabase.co/functions/v1/library-access', {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  }));
  return { calls, backend, handle, request };
}

test('students can use ID and PIN without a staff token; leading-zero PIN is preserved', async () => {
  const f = fixture();
  const response = await f.request({ action: 'student_login', student_code: '1234', pin: '0042' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { session: { access_token: 'student-token', refresh_token: 'refresh-token' } });
  assert.deepEqual(f.calls, ['login']);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('wrong PIN and nonexistent ID have the same generic response', async () => {
  const f = fixture();
  const wrong = await f.request({ action: 'student_login', student_code: '1234', pin: '0000' });
  const absent = await f.request({ action: 'student_login', student_code: '9999', pin: '0042' });
  assert.equal(wrong.status, 401);
  assert.equal(absent.status, 401);
  assert.deepEqual(await wrong.json(), await absent.json());
});

test('anonymous and nonstaff requests cannot register students or reset PINs', async () => {
  for (const token of [undefined, 'unapproved']) {
    const f = fixture();
    for (const body of [
      { action: 'register_student', name: 'Lan', school: 'School', class_name: '5A', pin: '0042', request_id: studentId },
      { action: 'reset_student_pin', user_id: studentId, pin: '0042' },
    ]) assert.ok([401, 403].includes((await f.request(body, token)).status));
    assert.ok(!f.calls.includes('register'));
    assert.ok(!f.calls.includes('reset'));
  }
});

test('staff registration validates all fields and preserves a stable request ID', async () => {
  const f = fixture('librarian');
  const body = { action: 'register_student', name: ' Lan ', school: 'Village school', class_name: '5A', pin: '0042', request_id: studentId };
  const response = await f.request(body, 'approved');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.student.user_id, studentId);
  assert.equal(result.student.display_name, 'Lan');
  assert.equal(result.student.student_code, '1234');
  assert.equal('pin' in result.student, false);
  for (const invalid of [{ school: '' }, { pin: '123' }, { request_id: 'another-person' }, { name: 'x'.repeat(121) }]) {
    assert.equal((await f.request({ ...body, ...invalid }, 'approved')).status, 400);
  }
});

test('only administrators can create invitations and internal student emails are refused', async () => {
  const librarian = fixture('librarian');
  const body = { action: 'invite_staff', email: 'staff@example.org', role: 'librarian' };
  assert.equal((await librarian.request(body, 'approved')).status, 403);
  assert.ok(!librarian.calls.includes('invite'));
  const admin = fixture('administrator');
  assert.equal((await admin.request({ ...body, email: `student-${studentId}@students.heal.invalid` }, 'approved')).status, 400);
  assert.equal((await admin.request({ ...body, role: 'owner' }, 'approved')).status, 400);
  assert.equal((await admin.request(body, 'approved')).status, 200);
});

test('untrusted origins and oversized/malformed requests fail before backend work', async () => {
  const f = fixture();
  assert.equal((await f.request({ action: 'student_login', student_code: '1234', pin: '0042' }, undefined, 'https://other.example')).status, 403);
  assert.equal((await f.request({ x: 'x'.repeat(5000) })).status, 413);
  assert.equal((await f.handle(new Request('https://example.org', { method: 'POST', body: '{broken' }))).status, 400);
  assert.deepEqual(f.calls, []);
});

test('preflight supports the approved site without starting a session', async () => {
  const f = fixture();
  const response = await f.handle(new Request('https://example.org', { method: 'OPTIONS', headers: { origin: 'https://heal-edu-tech.vercel.app' } }));
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://heal-edu-tech.vercel.app');
  assert.deepEqual(f.calls, []);
});

test('backend errors do not expose credentials or provider internals', async () => {
  const f = fixture();
  f.backend.studentLogin = async () => { throw new Error('secret-service-role PIN0042'); };
  const response = await f.request({ action: 'student_login', student_code: '1234', pin: '0042' });
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /secret-service-role|0042/);
  f.backend.studentLogin = async () => { throw new AccessError('Please wait and try again.', 429); };
  assert.equal((await f.request({ action: 'student_login', student_code: '1234', pin: '0042' })).status, 429);
});
