# Staff accounts and student ID/PIN access

Status: prepared for review; not applied to the hosted database. Apply only at the
coordinated PR cutover. This migration immediately changes authenticated Data API
access, so applying it ahead of the Edge Function/frontend would interrupt legacy
student sign-ins.

This change preserves each existing student's Auth UUID and all linked reading,
learning and loan records. Public catalogue reading remains available without an
account. Private access requires current staff membership or a student session
authorized after a successful ID/PIN check.

## Deploy together

1. Back up the HEAL project and verify that the target is HEAL before applying SQL.
   Check `pgcrypto` is installed in `extensions`, `auth.sessions` contains `id` and
   `user_id`, and the existing request hook is
   `api_private.enforce_request_budget`. Do not replace another operator's hook.
2. Apply `20261205153616_staff_registered_students.sql` after all earlier
   migrations. It retains borrower UUIDs, assigns non-staff borrowers unique
   four-digit IDs from 1000–9999, and leaves their PIN disabled. It removes the
   automatic Auth-signup-to-borrower trigger. Existing staff borrower rows are
   retained for history and excluded from the student directory.
3. Deploy the `library-access` Edge Function with the normal Supabase URL,
   service-role key, public key and the trusted `HEAL_APP_ORIGIN`. The service key
   belongs only on the server. Use the reviewed function's deployment settings:
   its login handler is public and validates each privileged staff action itself.
   Its source is `supabase/functions/library-access/` (include `index.ts`,
   `backend.ts`, `handler.ts` and `deno.json`). The Supabase-provided server
   environment supplies `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
   `SUPABASE_ANON_KEY`. Set `HEAL_APP_ORIGIN` to the production website origin.
   Allow that origin's `/sign-in?mode=activate` URL in Auth redirect settings.
4. Disable public Auth signup in the hosted project's Auth settings. Deploy the
   matching frontend. These are hosted settings; changing the local config alone
   does not update production.
5. Test one administrator and one librarian before distributing student IDs. Set
   PINs for legacy students through the staff interface. The Edge Function marks
   legacy users as internal students and replaces their old password; it sends
   no student emails. Keep their UUIDs unchanged.

Reconcile the HEAL project's already-applied Location migration timestamp using
`docs/catalogue-database-rollout.md`. Do not blindly replay unmatched historical
migrations. This access migration changes the request gate immediately: schedule
the cutover with the matching frontend rather than applying it during PR review.

## RPC contracts

Staff-only RPCs:

- `register_library_student(p_user_id uuid, p_name text, p_school text,
  p_class_name text, p_pin text)` registers a precreated Auth identity whose
  trusted `app_metadata.account_kind` is `student`. The PIN is exactly four
  numeric digits. Identical retries retain the PIN/version; conflicts fail.
- `update_library_student(p_user_id uuid, p_name text, p_school text,
  p_class_name text)` updates the staff-managed profile.
- `reset_library_student_pin(p_user_id uuid, p_pin text)` changes the bcrypt PIN
  hash, increments the private session version, removes approved sessions, and
  clears the ID's failed-login lock. Returns the profile plus `session_version`.
- `list_staff_directory()` returns only `user_id`, `display_name`, `email`, and
  `role`; every current staff member may read it. Existing staff access changes
  remain administrator-only. Student identities cannot be granted staff access.
- `staff_record_student_contact(p_request_id uuid, p_loan_id uuid, p_channel text)`
  records the actual follow-up route: `in_person`, `school`, `email`, or `other`.
  Student records do not need an email. Retries require the same loan, staff
  actor and channel; new contacts are rejected after a loan is resolved.
  Existing contact rows remain unchanged, and the legacy two-argument
  `staff_record_loan_contact` still records email contacts for older clients.

Registration/update/reset profiles contain `user_id`, `student_code`,
`display_name`, `school`, `class_name`, `eligible`, and `pin_enabled`.
`staff_list_students` and `staff_get_student` retain their existing summaries and
add these fields. Student email is null. Loan results add student ID, school and
class; searches accept those fields and suppress internal student email.

Service-only RPCs, callable by the Edge Function and never by browsers:

- `student_access_login(p_student_code text, p_pin text)` returns
  `{ok:true,user_id,session_version}` or the same `{ok:false}` for wrong, unknown,
  disabled, unconfigured, or locked accounts. Failed checks return normally so
  their counters commit. Each valid four-digit ID, including an unknown ID,
  receives at most five failures in a 15-minute window before a 15-minute lock.
  Unknown/no-PIN IDs receive a dummy bcrypt check. This is per-ID throttling;
  configure ingress protection separately if an endpoint is exposed broadly.
- `authorize_student_session(p_user_id uuid, p_session_version bigint,
  p_session_id uuid)` returns `{ok:true}` after checking current eligibility,
  PIN version, internal identity and ownership of the real `auth.sessions` row.
  Call it after Auth issues the session and before returning tokens to the child.
- `staff_invitation_target(p_email text)` returns
  `{user_id,email,account_kind,is_student,pending_invitation,invited_by}` or null
  for the server-side invitation flow. It does not grant staff access. An existing
  account must not receive an activation/recovery link through this interface.
  The only retry exception is a never-activated invitation marked in trusted app
  metadata as `account_kind: staff_invitation`, with the same `invited_by` admin.
  A non-null `last_sign_in_at` ends that exception. Existing staff use their normal
  sign-in/password reset, and administrators use the reviewed role-change RPC.

## Session safety

The private allowlist links a real Auth session ID to the current credential
version. The request hook checks that allowlist, borrower eligibility and trusted
student account kind before its read-only/GET shortcut. A PIN reset clears it;
an old refresh token cannot authorize itself again. Removing eligibility also
clears sessions, so restoring eligibility requires another PIN login. Staff
revocation takes effect through the authoritative membership lookup.

`student_session_version` may remain in Auth app metadata as a diagnostic field.
It is not the authority: concurrent Auth metadata updates cannot restore an old
session or lock a correctly approved one. User-editable metadata never grants
access. PINs are not returned or stored as plaintext in database rows or logs.

The hook protects the Data API. Do not expose private schemas, add direct client
connections, or enable private Storage/Realtime access without equivalent
authorization. Review those paths if the application adds them later.

## Verification and recovery

Staff invitations create activation links for the administrator to share
privately; the function does not send email. Existing activated accounts never
receive an administrator-visible recovery link. A retry can recreate a link only
for the same administrator's trusted, never-activated pending invitation.
Existing staff role changes use the permission controls, and staff request their
own password resets. If Auth creation succeeds but marking the new invitation
fails, an operator must inspect that unactivated orphan account before retrying;
do not convert an unrelated existing account into a pending invitation.

Run `supabase/tests/run-local.py` on a POSIX host with PostgreSQL tools. It
replays every migration, runs rollback-only SQL suites and 24 concurrent-client
cases, including PIN reset/login races. `run-http-budget.py` supplies synthetic
approved student sessions to real local PostgREST and checks the HTTP boundary.
The lightweight local PGlite replay uses an Auth shim and cannot prove GoTrue,
email, hosted configuration, or multi-connection locking.

Hosted smoke checks must cover staff login, registration, student ID/PIN login,
private reading updates, PIN reset, old-session rejection, eligibility removal
and restoration, staff invitation, and unchanged historical loan/reading rows.
Do not print PINs, bearer tokens, hashes or service keys in release evidence.

If a deployment fails, keep account gating and private credentials intact while
repairing the Edge Function/frontend. Restoring an older public-signup frontend
does not restore authorization. Do not drop student tables, recreate Auth users,
or delete historical borrower rows as a rollback.
