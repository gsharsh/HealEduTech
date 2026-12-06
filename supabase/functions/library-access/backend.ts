import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.115.0';
import { AccessError } from './handler.ts';
import type { AccessBackend, StaffActor, StudentInput, StudentRecord, StudentSession } from './handler.ts';

// Stay below bcrypt's 72-byte boundary and satisfy mixed-character policies.
const randomPassword = () => `Aa1!${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`;
function requireResult<R extends { data: unknown; error: unknown }>(result: R): NonNullable<R['data']> {
  if (result.error || result.data == null) throw new AccessError('The change could not be completed. Keep your details and try again.', 503);
  return result.data as NonNullable<R['data']>;
}

export function createLibraryBackend(admin: SupabaseClient, caller: (token: string) => SupabaseClient, publicAuth: () => SupabaseClient, appOrigin: string): AccessBackend {
 return {
  async staffActor(token) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return null;
    const result = await admin.from('staff_members').select('role').eq('user_id', data.user.id).maybeSingle();
    if (result.error) throw new Error('Staff access lookup failed');
    const role = result.data?.role;
    return role === 'librarian' || role === 'administrator' ? { id: data.user.id, role } : null;
  },
  async registerStudent(token: string, actor: StaffActor, input: StudentInput) {
    const id = input.request_id;
    let existing = await admin.auth.admin.getUserById(id);
    if (!existing.data.user) {
      const created = await admin.auth.admin.createUser({
        id, email: `student-${id}@students.heal.invalid`, email_confirm: true,
        password: randomPassword(),
        app_metadata: { account_kind: 'student', student_session_version: 1, registration_request_id: id, registered_by: actor.id },
        user_metadata: { display_name: input.name, preferred_language: 'vi' },
      });
      // A retry can race its original request. Only reuse the exact request owner.
      existing = created.data.user ? created : await admin.auth.admin.getUserById(id);
    }
    const user = existing.data.user;
    if (!user || user.app_metadata.account_kind !== 'student' || user.app_metadata.registration_request_id !== id || user.app_metadata.registered_by !== actor.id) {
      throw new AccessError('This registration reference is unavailable. Start a new registration.', 409);
    }
    const student = requireResult(await caller(token).rpc('register_library_student', {
      p_user_id: id, p_name: input.name, p_school: input.school, p_class_name: input.class_name, p_pin: input.pin,
    })) as StudentRecord;
    requireResult(await admin.auth.admin.updateUserById(id, { user_metadata: { display_name: student.display_name, student_code: student.student_code } }));
    return student;
  },
  async resetStudentPin(token, userId, pin) {
    const student = requireResult(await caller(token).rpc('reset_library_student_pin', { p_user_id: userId, p_pin: pin }));
    const result = await admin.auth.admin.updateUserById(userId, {
      password: randomPassword(), app_metadata: { account_kind: 'student', student_session_version: student.session_version },
      user_metadata: { display_name: student.display_name, student_code: student.student_code },
    });
    requireResult(result);
  },
  async studentLogin(code, pin) {
    const verified = requireResult(await admin.rpc('student_access_login', { p_student_code: code, p_pin: pin }));
    if (!verified.ok) return null;
    const record = await admin.auth.admin.getUserById(verified.user_id);
    const user = requireResult(record).user;
    if (!user?.email) throw new Error('Student Auth record missing');
    // generateLink does not deliver mail. Exchange the one-use token internally.
    const link = requireResult(await admin.auth.admin.generateLink({ type: 'magiclink', email: user.email }));
    const hash = link.properties?.hashed_token;
    if (!hash) throw new Error('Student sign-in token missing');
    const auth = publicAuth();
    const verifiedSession = requireResult(await auth.auth.verifyOtp({ token_hash: hash, type: 'magiclink' }));
    const session = verifiedSession.session;
    if (!session) throw new Error('Student session missing');
    const claims = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.sub !== verified.user_id || typeof claims.session_id !== 'string') throw new Error('Invalid student session');
    // Fail closed if a PIN reset raced this login. Reset removes all allowlisted sessions.
    requireResult(await admin.rpc('authorize_student_session', {
      p_user_id: verified.user_id, p_session_version: verified.session_version, p_session_id: claims.session_id,
    }));
    return session as unknown as StudentSession;
  },
  async inviteStaff(token, email, role, actor) {
    const lookup = await admin.rpc('staff_invitation_target', { p_email: email });
    if (lookup.error) throw new Error('Invitation lookup failed');
    const target = lookup.data;
    if (target?.is_student || target?.account_kind === 'student') throw new AccessError('Student records cannot be converted into staff accounts. Use a separate staff email.');
    if (target?.user_id && !(target.pending_invitation === true && target.invited_by === actor.id)) {
      throw new AccessError('That email already has an account. Existing staff should sign in or request their own password reset. Use the staff permission controls to change a role.', 409);
    }
    const type = target?.user_id ? 'recovery' as const : 'invite' as const;
    const redirectTo = `${appOrigin}/sign-in?mode=activate`;
    const generated = requireResult(await admin.auth.admin.generateLink({ type, email, options: { redirectTo } }));
    if (!generated.user?.id || !generated.properties?.action_link) throw new Error('Staff invitation unavailable');
    // A retry may recreate a link only for this administrator's never-activated
    // invitation. Never generate recovery links for an existing person's account.
    if (!target?.user_id) requireResult(await admin.auth.admin.updateUserById(generated.user.id, {
      app_metadata: { account_kind: 'staff_invitation', invited_by: actor.id },
    }));
    if (generated.properties.redirect_to !== redirectTo) throw new AccessError('Enable the staff activation redirect in Supabase Auth settings before creating invitations.', 503);
    requireResult(await caller(token).rpc('set_staff_access', { p_email: email, p_role: role }));
    return generated.properties.action_link;
  },
};
}
