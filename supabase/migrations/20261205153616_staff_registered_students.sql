-- Staff-created student identities reuse Auth UUIDs, so reading/loan history is retained.
-- Apply together with the trusted library-access Edge Function and disabled public signup.
begin;
-- The new account gate only protects requests when PostgREST invokes this hook.
-- Do not overwrite an operator's replacement or silently accept a disabled hook.
do $$
declare authenticator_id oid;
begin
 select oid into authenticator_id from pg_roles where rolname='authenticator';
 if authenticator_id is null then
  raise exception 'PostgREST authenticator role is required before installing student access';
 end if;
 if exists(
  select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) setting
  where s.setrole in (0,authenticator_id) and s.setdatabase in (0,(select oid from pg_database where datname=current_database()))
   and setting like 'pgrst.db_pre_request=%'
   and split_part(setting,'=',2)<>'api_private.enforce_request_budget'
 ) then
  raise exception 'An existing or disabled PostgREST pre-request hook must be composed with the student account gate before installation';
 end if;
 if not exists(
  select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) setting
  where s.setrole in (0,authenticator_id) and s.setdatabase in (0,(select oid from pg_database where datname=current_database()))
   and setting='pgrst.db_pre_request=api_private.enforce_request_budget'
 ) then
  raise exception 'The EVG PostgREST request hook must be installed before student access';
 end if;
end; $$;
create extension if not exists pgcrypto with schema extensions;
create schema student_private;
revoke all on schema student_private from public,anon,authenticated;
create sequence student_private.student_codes minvalue 1000 maxvalue 9999 no cycle;
alter table public.circulation_borrowers
 add column student_code text unique check(student_code ~ '^[1-9][0-9]{3}$'),
 add column school text not null default '' check(char_length(school)<=120),
 add column class_name text not null default '' check(char_length(class_name)<=80);

drop trigger if exists on_auth_user_created_circulation_borrower on auth.users;
drop function public.create_circulation_borrower_for_new_user();
-- Existing non-staff borrowers get IDs but cannot sign in until staff sets a PIN.
update public.circulation_borrowers cb set student_code=nextval('student_private.student_codes')::text
where not exists(select 1 from public.staff_members s where s.user_id=cb.user_id);
create table student_private.credentials(
 user_id uuid primary key references public.circulation_borrowers(user_id) on delete cascade,
 pin_hash text,
 session_version bigint not null default 1 check(session_version>0),
 updated_at timestamptz not null default now()
);
create table student_private.login_attempts(
 student_code text primary key check(student_code ~ '^[1-9][0-9]{3}$'),
 window_started_at timestamptz not null,
 failures integer not null default 0 check(failures between 0 and 5),
 locked_until timestamptz
);
create table student_private.sessions(
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 user_id uuid not null references student_private.credentials(user_id) on delete cascade,
 session_version bigint not null,
 authorized_at timestamptz not null default now()
);
create table student_private.login_dummy(singleton boolean primary key default true check(singleton),pin_hash text not null);
insert into student_private.login_dummy(singleton,pin_hash) values(true,extensions.crypt('0000',extensions.gen_salt('bf',10)));
create index student_sessions_user_idx on student_private.sessions(user_id);
alter table student_private.credentials enable row level security;
alter table student_private.login_attempts enable row level security;
alter table student_private.sessions enable row level security;
alter table student_private.login_dummy enable row level security;
revoke all on all tables in schema student_private from public,anon,authenticated;
revoke all on all sequences in schema student_private from public,anon,authenticated;
insert into student_private.credentials(user_id)
select cb.user_id from public.circulation_borrowers cb where cb.student_code is not null;

create function student_private.validate_profile(p_name text,p_school text,p_class_name text) returns void
language plpgsql immutable set search_path='' as $$
begin
 if p_name is null or char_length(trim(p_name)) not between 1 and 120
 or p_school is null or char_length(trim(p_school))>120
 or p_class_name is null or char_length(trim(p_class_name))>80 then
  raise exception 'Name, school or class is invalid' using errcode='22023'; end if;
end; $$;
create function student_private.profile(p_user_id uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('user_id',cb.user_id,'student_code',cb.student_code,
 'display_name',cb.display_name,'school',cb.school,'class_name',cb.class_name,
 'eligible',cb.eligible,'pin_enabled',c.pin_hash is not null)
 from public.circulation_borrowers cb join student_private.credentials c using(user_id)
 where cb.user_id=p_user_id and not exists(select 1 from public.staff_members s where s.user_id=cb.user_id);
$$;

create function public.register_library_student(p_user_id uuid,p_name text,p_school text,p_class_name text,p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; cb public.circulation_borrowers; credential student_private.credentials;
begin
 actor:=circulation_private.require_staff();
 perform student_private.validate_profile(p_name,p_school,p_class_name);
 if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise exception 'PIN must contain four digits' using errcode='22023'; end if;
 if p_user_id is null or not exists(select 1 from auth.users u where u.id=p_user_id and u.raw_app_meta_data->>'account_kind'='student')
 or exists(select 1 from public.staff_members s where s.user_id=p_user_id) then
  raise exception 'An internal student identity is required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('student-register:'||p_user_id::text,0));
 select * into cb from public.circulation_borrowers where user_id=p_user_id for update;
 if found then
  select * into credential from student_private.credentials where user_id=p_user_id for update;
  if cb.display_name is distinct from trim(p_name) or cb.school is distinct from trim(p_school)
   or cb.class_name is distinct from trim(p_class_name) or credential.pin_hash is null
   or extensions.crypt(p_pin,credential.pin_hash) is distinct from credential.pin_hash then
   raise exception 'Registration request conflicts with an existing student' using errcode='23505'; end if;
  return student_private.profile(p_user_id);
 end if;
 insert into public.circulation_borrowers(user_id,display_name,eligible,registered_by,student_code,school,class_name)
 values(p_user_id,trim(p_name),true,actor,nextval('student_private.student_codes')::text,trim(p_school),trim(p_class_name));
 insert into student_private.credentials(user_id,pin_hash)
 values(p_user_id,extensions.crypt(p_pin,extensions.gen_salt('bf',10)))
 on conflict(user_id) do update set pin_hash=excluded.pin_hash;
 return student_private.profile(p_user_id);
end; $$;

create function public.update_library_student(p_user_id uuid,p_name text,p_school text,p_class_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform circulation_private.require_staff();
 perform student_private.validate_profile(p_name,p_school,p_class_name);
 update public.circulation_borrowers cb set display_name=trim(p_name),school=trim(p_school),class_name=trim(p_class_name),updated_at=now()
 where cb.user_id=p_user_id and cb.student_code is not null
 and not exists(select 1 from public.staff_members s where s.user_id=cb.user_id);
 if not found then raise exception 'Student is not registered' using errcode='23503'; end if;
 return student_private.profile(p_user_id);
end; $$;

create function public.reset_library_student_pin(p_user_id uuid,p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare code text; version bigint;
begin
 perform circulation_private.require_staff();
 if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise exception 'PIN must contain four digits' using errcode='22023'; end if;
 select cb.student_code into code from public.circulation_borrowers cb where cb.user_id=p_user_id
 and not exists(select 1 from public.staff_members s where s.user_id=cb.user_id) for update;
 if code is null then raise exception 'Student is not registered' using errcode='23503'; end if;
 update student_private.credentials set pin_hash=extensions.crypt(p_pin,extensions.gen_salt('bf',10)),
 session_version=session_version+1,updated_at=now() where user_id=p_user_id returning session_version into version;
 delete from student_private.sessions where user_id=p_user_id;
 delete from student_private.login_attempts where student_code=code;
 return student_private.profile(p_user_id)||jsonb_build_object('session_version',version);
end; $$;

-- This RPC is invoked only by the Edge Function's service client. Never expose
-- it to browsers. Failed attempts return normally so their counter is committed.
create function public.student_access_login(p_student_code text,p_pin text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare attempt student_private.login_attempts; cb public.circulation_borrowers;
 credential student_private.credentials; checked_at timestamptz:=clock_timestamp(); valid boolean; hash text; pin_matches boolean;
begin
 if p_student_code is null or p_student_code !~ '^[1-9][0-9]{3}$' then return '{"ok":false}'::jsonb; end if;
 -- All syntactically valid IDs, including unknown IDs, share bounded per-ID throttling.
 insert into student_private.login_attempts(student_code,window_started_at) values(p_student_code,checked_at) on conflict do nothing;
 select * into attempt from student_private.login_attempts where student_code=p_student_code for update;
 if attempt.locked_until>checked_at then return '{"ok":false}'::jsonb; end if;
 if attempt.window_started_at<=checked_at-interval '15 minutes' then
  update student_private.login_attempts set failures=0,window_started_at=checked_at,locked_until=null where student_code=p_student_code;
  attempt.failures:=0;
 end if;
 select * into cb from public.circulation_borrowers where student_code=p_student_code;
 select * into credential from student_private.credentials where user_id=cb.user_id;
 hash:=coalesce(credential.pin_hash,(select pin_hash from student_private.login_dummy where singleton));
 pin_matches:=extensions.crypt(coalesce(p_pin,''),hash)=hash;
 valid:=p_pin ~ '^[0-9]{4}$' and pin_matches and cb.eligible and credential.pin_hash is not null
  and not exists(select 1 from public.staff_members s where s.user_id=cb.user_id)
  and exists(select 1 from auth.users u where u.id=cb.user_id and u.raw_app_meta_data->>'account_kind'='student');
 if coalesce(valid,false) then
  update student_private.login_attempts set failures=0,window_started_at=checked_at,locked_until=null where student_code=p_student_code;
  return jsonb_build_object('ok',true,'user_id',cb.user_id,'session_version',credential.session_version);
 end if;
 update student_private.login_attempts set failures=least(failures+1,5),
 locked_until=case when failures+1>=5 then checked_at+interval '15 minutes' else null end where student_code=p_student_code;
 return '{"ok":false}'::jsonb;
end; $$;

create function public.authorize_student_session(p_user_id uuid,p_session_version bigint,p_session_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare credential student_private.credentials;
begin
 -- Lock the borrower before credentials, matching reset/removal lock ordering.
 perform 1 from public.circulation_borrowers cb where cb.user_id=p_user_id and cb.eligible and cb.student_code is not null for update;
 if not found then raise exception 'Student access is unavailable' using errcode='42501'; end if;
 select * into credential from student_private.credentials where user_id=p_user_id for update;
 if credential.pin_hash is null or credential.session_version is distinct from p_session_version
 or exists(select 1 from public.staff_members s where s.user_id=p_user_id)
 or not exists(select 1 from auth.sessions s where s.id=p_session_id and s.user_id=p_user_id)
 or not exists(select 1 from auth.users u where u.id=p_user_id and u.raw_app_meta_data->>'account_kind'='student') then
  raise exception 'Student access is unavailable' using errcode='42501'; end if;
 insert into student_private.sessions(session_id,user_id,session_version) values(p_session_id,p_user_id,p_session_version)
 on conflict(session_id) do update set user_id=excluded.user_id,session_version=excluded.session_version,authorized_at=now();
 return '{"ok":true}'::jsonb;
end; $$;

revoke all on all functions in schema student_private from public,anon,authenticated;
revoke all on function public.register_library_student(uuid,text,text,text,text),public.update_library_student(uuid,text,text,text),public.reset_library_student_pin(uuid,text) from public,anon;
grant execute on function public.register_library_student(uuid,text,text,text,text),public.update_library_student(uuid,text,text,text),public.reset_library_student_pin(uuid,text) to authenticated;
revoke all on function public.student_access_login(text,text),public.authorize_student_session(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.student_access_login(text,text),public.authorize_student_session(uuid,bigint,uuid) to service_role;
-- The Edge Function verifies current membership with a service-client SELECT.
-- Do not depend on provider-managed default table privileges.
grant usage on schema public to service_role;
grant select on public.staff_members to service_role;

-- Legacy staff registration can create an ID without enabling PIN access.
create function student_private.assign_student_code() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.staff_members s where s.user_id=new.user_id) and new.student_code is null then
  new.student_code:=nextval('student_private.student_codes')::text;
 end if;
 return new;
end; $$;
create function student_private.initialize_credentials() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.student_code is not null and not exists(select 1 from public.staff_members s where s.user_id=new.user_id) then
  insert into student_private.credentials(user_id) values(new.user_id) on conflict do nothing;
 end if;
 return new;
end; $$;
create trigger borrower_student_code before insert on public.circulation_borrowers for each row execute function student_private.assign_student_code();
create trigger borrower_student_credentials after insert on public.circulation_borrowers for each row execute function student_private.initialize_credentials();
-- register_library_student inserts the credential row after the borrower trigger.
-- Its upsert below fills that empty credential without changing an existing PIN.

create function student_private.revoke_ineligible_sessions() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.eligible=false and old.eligible is distinct from new.eligible then
  delete from student_private.sessions where user_id=new.user_id;
 end if;
 return new;
end; $$;
create trigger borrower_student_session_revocation after update of eligible on public.circulation_borrowers
 for each row execute function student_private.revoke_ineligible_sessions();

create function student_private.require_current_account() returns void
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); claims jsonb:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
begin
 if claims->>'role'='service_role' then return; end if;
 if actor is null then
  if claims->>'role'='authenticated' then raise exception 'Sign in with staff access or your student ID and PIN' using errcode='42501'; end if;
  return;
 end if;
 if exists(select 1 from public.staff_members where user_id=actor) then return; end if;
 if claims->'app_metadata'->>'account_kind'='student'
 and exists(select 1 from public.circulation_borrowers cb
  join student_private.credentials c using(user_id)
  join student_private.sessions s on s.user_id=c.user_id and s.session_version=c.session_version
  join auth.sessions a on a.id=s.session_id and a.user_id=c.user_id
  where cb.user_id=actor and cb.eligible and cb.student_code is not null and c.pin_hash is not null
  and s.session_id::text=claims->>'session_id') then return; end if;
 raise exception 'Sign in with staff access or your student ID and PIN' using errcode='42501';
end; $$;

-- Keep the committed-write quota intact, but gate reads before its early return.
-- Preserve the hook's OID for existing prepared calls. Copy its exact current
-- implementation to a private helper, then replace the original function body.
do $$ declare implementation text;
begin
 implementation:=pg_get_functiondef('api_private.enforce_request_budget()'::regprocedure);
 execute replace(implementation,
  'CREATE OR REPLACE FUNCTION api_private.enforce_request_budget()',
  'CREATE OR REPLACE FUNCTION api_private.enforce_write_budget()');
end; $$;
revoke all on function api_private.enforce_write_budget() from public,anon,authenticated;
create or replace function api_private.enforce_request_budget() returns void
language plpgsql security definer set search_path='' as $$
begin
 perform student_private.require_current_account();
 if coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'role'='service_role' then return; end if;
 perform api_private.enforce_write_budget();
end; $$;
revoke all on function api_private.enforce_request_budget() from public;
grant execute on function api_private.enforce_request_budget() to anon,authenticated,service_role;
grant usage on schema api_private to service_role;

create function public.list_staff_directory()
returns table(user_id uuid,display_name text,email text,role text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform circulation_private.require_staff();
 return query select s.user_id,coalesce(nullif(trim(u.raw_user_meta_data->>'display_name'),''),u.email::text),u.email::text,s.role
 from public.staff_members s join auth.users u on u.id=s.user_id order by lower(u.email::text);
end; $$;
create function public.staff_invitation_target(p_email text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if p_email is null or char_length(trim(p_email)) not between 3 and 254 then raise exception 'Email is invalid' using errcode='22023'; end if;
 return (select jsonb_build_object('user_id',u.id,'email',u.email,
 'account_kind',u.raw_app_meta_data->>'account_kind',
 'pending_invitation',coalesce(u.raw_app_meta_data->>'account_kind'='staff_invitation',false) and u.last_sign_in_at is null,
 'invited_by',u.raw_app_meta_data->>'invited_by',
 'is_student',coalesce(u.raw_app_meta_data->>'account_kind'='student',false) or exists(select 1 from public.circulation_borrowers cb where cb.user_id=u.id and cb.student_code is not null))
 from auth.users u where lower(u.email::text)=lower(trim(p_email)) limit 1);
end; $$;
revoke all on function public.list_staff_directory() from public,anon;
grant execute on function public.list_staff_directory() to authenticated;
revoke all on function public.staff_invitation_target(text) from public,anon,authenticated;
grant execute on function public.staff_invitation_target(text) to service_role;
revoke all on all functions in schema student_private from public,anon,authenticated;

create or replace function staff_private._set_staff_access(p_email text, p_role text)
returns table(
  user_id uuid,
  email text,
  role text,
  created_at timestamptz,
  updated_at timestamptz,
  granted_by uuid,
  granted_by_email text
) language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid;
  target_id uuid;
  target_email text;
  next_role text;
begin
  actor_id := staff_private.require_admin();
  next_role := staff_private.ensure_valid_role(p_role);
  select f.user_id, f.email into target_id, target_email
  from staff_private.find_user_by_email(p_email) f;
  if target_id is null then
    raise exception 'No Auth account exists for that email' using errcode = '23503';
  end if;

  if exists(select 1 from public.circulation_borrowers cb where cb.user_id=target_id and cb.student_code is not null)
     or exists(select 1 from auth.users u where u.id=target_id and u.raw_app_meta_data->>'account_kind'='student') then
    raise exception 'Student identities cannot receive staff access' using errcode='42501';
  end if;
  perform staff_private.lock_admin_invariants();
  perform staff_private.assert_admin_will_remain(target_id, next_role);

  insert into public.staff_members(user_id, role, granted_by, updated_at)
  values (target_id, next_role, actor_id, now())
  on conflict on constraint staff_members_pkey do update
  set role = excluded.role,
      granted_by = excluded.granted_by,
      updated_at = now();

  return query
    select sm.user_id,
           target_email,
           sm.role,
           sm.created_at,
           sm.updated_at,
           sm.granted_by,
           gu.email::text
    from public.staff_members sm
    left join auth.users gu on gu.id = sm.granted_by
    where sm.user_id = target_id;
end;
$$;


create or replace function staff_oversight_private.students()
returns table (
  user_id uuid, display_name text, email text, preferred_language text, created_at timestamptz,
  registered boolean, eligible boolean, currently_reading_count bigint, finished_count bigint,
  active_loan_count bigint, overdue_loan_count bigint
) language sql stable set search_path = '' as $$
  select u.id,
    cb.display_name,
    null::text, case when u.raw_user_meta_data->>'preferred_language' = 'vi' then 'vi' else 'en' end,
    u.created_at, cb.user_id is not null, coalesce(cb.eligible, false),
    (select count(*) from public.reading_records r where r.user_id = u.id and r.status = 'currently_reading'),
    (select count(*) from public.reading_records r where r.user_id = u.id and r.status = 'finished'),
    (select count(*) from public.loans l where l.borrower_user_id = u.id and l.resolved_at is null),
    (select count(*) from public.loans l where l.borrower_user_id = u.id and l.resolved_at is null and l.due_date < staff_oversight_private.centre_today())
  from auth.users u join public.circulation_borrowers cb on cb.user_id = u.id
  where cb.student_code is not null and not exists (select 1 from public.staff_members sm where sm.user_id = u.id);
$$;


create or replace function staff_oversight_private.loans()
returns table (
  id uuid, borrower_user_id uuid, borrower_name text, borrower_email text, preferred_language text,
  copy_id uuid, inventory_code text, book_id uuid, title_en text, title_vi text,
  checked_out_at timestamptz, due_date date, resolved_at timestamptz, resolution text, return_condition text,
  days_overdue integer, latest_contact_at timestamptz, latest_contact_by text
) language sql stable set search_path = '' as $$
  select l.id, l.borrower_user_id,
    cb.display_name,
    case when cb.student_code is not null then null::text else u.email::text end, case when u.raw_user_meta_data->>'preferred_language' = 'vi' then 'vi' else 'en' end,
    l.copy_id, c.inventory_code, b.id, b.title_en, b.title_vi,
    l.checked_out_at, l.due_date, l.resolved_at, l.resolution, l.return_condition,
    case when l.resolved_at is null then greatest(0, staff_oversight_private.centre_today() - l.due_date) else 0 end,
    lc.contacted_at, lc.actor_name
  from public.loans l
  join public.circulation_borrowers cb on cb.user_id = l.borrower_user_id
  join auth.users u on u.id = l.borrower_user_id
  join public.book_copies c on c.id = l.copy_id
  join public.books b on b.id = c.book_id
  left join lateral (
    select x.contacted_at, x.actor_name from public.loan_contacts x where x.loan_id = l.id
    order by x.contacted_at desc, x.id desc limit 1
  ) lc on true;
$$;


create or replace function public.staff_list_students(p_search text default '', p_page integer default 1, p_page_size integer default 25, p_filter text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare result jsonb;
begin
  perform circulation_private.require_staff();
  perform staff_oversight_private.validate_page(p_page, p_page_size);
  if p_filter is null or p_filter not in ('all','eligible','removed','reading','finished','borrowers','overdue')
    or length(coalesce(p_search,'')) > 200 then
    raise exception 'Invalid student filter' using errcode = '22023';
  end if;
  with filtered as materialized (
    select s.*,cb.student_code,cb.school,cb.class_name,(c.pin_hash is not null) as pin_enabled
    from staff_oversight_private.students() s join public.circulation_borrowers cb using(user_id) join student_private.credentials c using(user_id)
    where (coalesce(trim(p_search),'') = '' or strpos(lower(s.display_name || ' ' || coalesce(cb.student_code,'') || ' ' || cb.school || ' ' || cb.class_name), lower(trim(p_search))) > 0)
      and case p_filter
        when 'eligible' then s.registered and s.eligible
        when 'removed' then s.registered and not s.eligible
        when 'reading' then s.currently_reading_count > 0
        when 'finished' then s.finished_count > 0
        when 'borrowers' then s.active_loan_count > 0
        when 'overdue' then s.overdue_loan_count > 0
        else true
      end
  ), page_rows as (
    select * from filtered order by lower(display_name), user_id limit p_page_size offset (p_page - 1) * p_page_size
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(p) order by lower(p.display_name), p.user_id) from page_rows p), '[]'::jsonb),
    'total', (select count(*) from filtered), 'page', p_page, 'page_size', p_page_size
  ) into result;
  return result;
end;
$$;


create or replace function public.staff_get_student(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  perform circulation_private.require_staff();
  select to_jsonb(s)||student_private.profile(s.user_id) into result from staff_oversight_private.students() s where s.user_id = p_user_id;
  if result is null then return null; end if;
  return result || jsonb_build_object('reading_topics', coalesce((
    select jsonb_agg(to_jsonb(topics) order by topics.topic) from (
      select b.topic, count(*) filter (where r.status = 'currently_reading') as reading,
        count(*) filter (where r.status = 'finished') as finished
      from public.reading_records r join public.books b on b.id = r.book_id
      where r.user_id = p_user_id group by b.topic
    ) topics), '[]'::jsonb));
end;
$$;


create or replace function public.staff_list_loans(
  p_search text default '',
  p_status text default 'all',
  p_student_id uuid default null,
  p_book_id uuid default null,
  p_page integer default 1,
  p_page_size integer default 25
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare result jsonb; today date;
begin
  perform circulation_private.require_staff();
  perform staff_oversight_private.validate_page(p_page, p_page_size);
  today := staff_oversight_private.centre_today();
  if p_status is null or p_status not in ('all','active','overdue','followup','returned','lost','due_soon','age_1_7','age_8_14','age_15_plus')
    or length(coalesce(p_search,'')) > 200 then
    raise exception 'Invalid loan filter' using errcode = '22023';
  end if;
  with filtered as materialized (
    select l.*,cb.student_code,cb.school,cb.class_name from staff_oversight_private.loans() l join public.circulation_borrowers cb on cb.user_id=l.borrower_user_id
    where (p_student_id is null or l.borrower_user_id = p_student_id)
      and (p_book_id is null or l.book_id = p_book_id)
      and (coalesce(trim(p_search),'') = '' or strpos(lower(l.borrower_name || ' ' || coalesce(cb.student_code,'') || ' ' || cb.school || ' ' || cb.class_name || ' ' || l.title_en || ' ' || l.title_vi || ' ' || l.inventory_code), lower(trim(p_search))) > 0)
      and case p_status
        when 'active' then l.resolved_at is null
        when 'overdue' then l.resolved_at is null and l.days_overdue > 0
        when 'followup' then l.resolved_at is null and l.days_overdue >= 7
        when 'returned' then l.resolution = 'returned'
        when 'lost' then l.resolution = 'lost'
        when 'due_soon' then l.resolved_at is null and l.due_date between today and today + 6
        when 'age_1_7' then l.resolved_at is null and l.days_overdue between 1 and 7
        when 'age_8_14' then l.resolved_at is null and l.days_overdue between 8 and 14
        when 'age_15_plus' then l.resolved_at is null and l.days_overdue >= 15
        else true
      end
  ), page_rows as (
    select * from filtered order by checked_out_at asc, borrower_name, id limit p_page_size offset (p_page - 1) * p_page_size
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(p) order by p.checked_out_at asc, p.borrower_name, p.id) from page_rows p), '[]'::jsonb),
    'total', (select count(*) from filtered), 'page', p_page, 'page_size', p_page_size
  ) into result;
  return result;
end;
$$;

-- Children have no contact email; staff can record the actual follow-up route.
-- The original two-argument RPC remains an email action for open old clients.
alter table public.loan_contacts drop constraint loan_contacts_channel_check;
alter table public.loan_contacts add constraint loan_contacts_channel_check
 check(channel in ('email','in_person','school','other'));

create function public.staff_record_student_contact(p_request_id uuid,p_loan_id uuid,p_channel text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; result public.loan_contacts; loan public.loans; staff_name text;
begin
 actor:=circulation_private.require_staff();
 if p_request_id is null or p_loan_id is null or p_channel is null
 or p_channel not in ('email','in_person','school','other') then
  raise exception 'Request, loan and a valid contact method are required' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('loan-contact:'||p_request_id::text,0));
 select * into result from public.loan_contacts where id=p_request_id;
 if result.id is not null then
  if result.loan_id<>p_loan_id or result.actor_user_id is distinct from actor or result.channel<>p_channel then
   raise exception 'Contact request conflicts with an existing request' using errcode='23505'; end if;
  return to_jsonb(result);
 end if;
 -- Match resolution's lock protocol: do not acquire a copy lock after the loan.
 select * into loan from public.loans where id=p_loan_id for update;
 if loan.id is null then raise exception 'Loan not found' using errcode='23503'; end if;
 if loan.resolved_at is not null then raise exception 'Loan has already been resolved' using errcode='55000'; end if;
 select coalesce(nullif(trim(u.raw_user_meta_data->>'display_name'),''),u.email::text,actor::text)
 into staff_name from auth.users u where u.id=actor;
 insert into public.loan_contacts(id,loan_id,actor_user_id,actor_name,channel)
 values(p_request_id,p_loan_id,actor,staff_name,p_channel) returning * into result;
 return to_jsonb(result);
end; $$;
revoke all on function public.staff_record_student_contact(uuid,uuid,text) from public,anon;
grant execute on function public.staff_record_student_contact(uuid,uuid,text) to authenticated;

create or replace function public.staff_record_loan_contact(p_request_id uuid,p_loan_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 return public.staff_record_student_contact(p_request_id,p_loan_id,'email');
end; $$;
-- CREATE OR REPLACE keeps the legacy function's existing ACL and signature.

notify pgrst,'reload schema';
commit;
