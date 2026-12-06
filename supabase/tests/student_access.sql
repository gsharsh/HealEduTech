-- Rollback-only: synthetic Auth/session records model trusted GoTrue output.
-- This checks database authorization, not JWT signature verification or email.
begin;
insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values
 ('a1000000-0000-4000-8000-000000000001','student-admin@example.invalid','{}','{"display_name":"Staff Admin"}'),
 ('a1000000-0000-4000-8000-000000000002','student-librarian@example.invalid','{}','{"display_name":"Staff Helper"}'),
 ('a1000000-0000-4000-8000-000000000003','internal-one@example.invalid','{"account_kind":"student","student_session_version":1}','{"display_name":"Forged child name"}'),
 ('a1000000-0000-4000-8000-000000000004','internal-two@example.invalid','{"account_kind":"student","student_session_version":1}','{}'),
 ('a1000000-0000-4000-8000-000000000005','legacy-student@example.invalid','{}','{"account_kind":"student","student_session_version":1}');
insert into public.staff_members(user_id,role) values
 ('a1000000-0000-4000-8000-000000000001','administrator'),('a1000000-0000-4000-8000-000000000002','librarian');
do $$ begin
 if exists(select 1 from public.circulation_borrowers where user_id::text like 'a1000000-%') then raise exception 'Auth signup automatically created students'; end if;
 if has_function_privilege('authenticated','public.student_access_login(text,text)','execute')
 or has_function_privilege('anon','public.authorize_student_session(uuid,bigint,uuid)','execute') then raise exception 'Service-only APIs exposed'; end if;
 if has_table_privilege('anon','public.staff_members','SELECT') then raise exception 'Anonymous staff membership access expanded'; end if;
end $$;
insert into public.circulation_borrowers(user_id,display_name,registered_by)
 values('a1000000-0000-4000-8000-000000000005','Legacy borrower','a1000000-0000-4000-8000-000000000002');
do $$ begin
 if not exists(select 1 from public.circulation_borrowers where user_id='a1000000-0000-4000-8000-000000000005' and student_code ~ '^[1-9][0-9]{3}$')
 or not exists(select 1 from student_private.credentials where user_id='a1000000-0000-4000-8000-000000000005' and pin_hash is null) then raise exception 'Legacy borrower ID/PIN migration contract failed'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.register_library_student('a1000000-0000-4000-8000-000000000003',' Minh ',' School A ',' 5A ','1234');
select public.register_library_student('a1000000-0000-4000-8000-000000000003','Minh','School A','5A','1234');
select public.register_library_student('a1000000-0000-4000-8000-000000000004','Lan','School B','6B','5678');
do $$ declare row jsonb; begin
 row:=public.staff_get_student('a1000000-0000-4000-8000-000000000003');
 if row->>'display_name'<>'Minh' or row->>'school'<>'School A' or row->>'class_name'<>'5A'
 or row->>'student_code' !~ '^[1-9][0-9]{3}$' or not(row->>'pin_enabled')::boolean
 or row->>'email' is not null or row ? 'pin_hash' or row ? 'pin' then raise exception 'Unsafe or incorrect student profile'; end if;
 if (public.staff_list_students(row->>'student_code')->>'total')::int<>1
 or (public.staff_list_students('School B')->>'total')::int<>1 then raise exception 'Student ID/school search failed'; end if;
 if (select count(*) from public.list_staff_directory())<>2 then raise exception 'Staff directory missing members'; end if;
 begin
  perform public.register_library_student('a1000000-0000-4000-8000-000000000003','Changed','School A','5A','1234');
  raise exception 'Conflicting registration changed student';
 exception when unique_violation then null; end;
 begin
  perform public.register_library_student('a1000000-0000-4000-8000-000000000005','Legacy','','','1234');
  raise exception 'User-editable metadata authorized internal identity';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.reset_library_student_pin('a1000000-0000-4000-8000-000000000003','12');
  raise exception 'Invalid PIN accepted';
 exception when invalid_parameter_value then null; end;
end $$;
select public.update_library_student('a1000000-0000-4000-8000-000000000003','Minh Updated','School C','7C');
reset role;
select set_config('test.student_code',(select student_code from public.circulation_borrowers where user_id='a1000000-0000-4000-8000-000000000003'),true);
do $$ begin
 if (select session_version from student_private.credentials where user_id='a1000000-0000-4000-8000-000000000003')<>1 then raise exception 'Registration retry reset credentials'; end if;
 if (select pin_hash='1234' or pin_hash not like '$2%' from student_private.credentials where user_id='a1000000-0000-4000-8000-000000000003') then raise exception 'PIN is not bcrypt'; end if;
end $$;
set local role service_role;
do $$ declare result jsonb; i int; begin
 if (select count(*) from public.staff_members where user_id in ('a1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002') and role in ('administrator','librarian'))<>2 then
  raise exception 'Edge service client cannot read current staff membership'; end if;
 for i in 1..5 loop
  result:=public.student_access_login(current_setting('test.student_code'),'0000');
  if result<>'{"ok":false}'::jsonb then raise exception 'Invalid PIN response reveals account data'; end if;
 end loop;
 if public.student_access_login(current_setting('test.student_code'),'1234')<>'{"ok":false}'::jsonb then raise exception 'Locked PIN accepted'; end if;
 for i in 1..5 loop perform public.student_access_login('8999','1234'); end loop;
 if public.staff_invitation_target('internal-one@example.invalid')->>'is_student'<>'true' then raise exception 'Student invitation classification failed'; end if;
end $$;
reset role;
update auth.users set raw_app_meta_data='{"account_kind":"staff_invitation","invited_by":"a1000000-0000-4000-8000-000000000001"}' where id='a1000000-0000-4000-8000-000000000002';
set local role service_role;
do $$ declare target jsonb; begin
 target:=public.staff_invitation_target('student-librarian@example.invalid');
 if target->>'pending_invitation'<>'true' or target->>'invited_by'<>'a1000000-0000-4000-8000-000000000001' then raise exception 'Pending invitation ownership missing'; end if;
end $$;
reset role;
update auth.users set last_sign_in_at=now() where id='a1000000-0000-4000-8000-000000000002';
set local role service_role;
do $$ begin
 if public.staff_invitation_target('student-librarian@example.invalid')->>'pending_invitation'<>'false' then raise exception 'Activated invitation remains reusable'; end if;
end $$;
reset role;
do $$ begin
 if (select failures from student_private.login_attempts where student_code=current_setting('test.student_code'))<>5
 or (select locked_until from student_private.login_attempts where student_code='8999') is null then raise exception 'Failed/unknown ID attempts did not persist'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select public.reset_library_student_pin('a1000000-0000-4000-8000-000000000003','4321');
reset role;
insert into auth.sessions(id,user_id) values
 ('a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000003'),
 ('a2000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000004'),
 ('a2000000-0000-4000-8000-000000000003','a1000000-0000-4000-8000-000000000003');
set local role service_role;
do $$ declare result jsonb; begin
 result:=public.student_access_login(current_setting('test.student_code'),'4321');
 if not(result->>'ok')::boolean or (result->>'session_version')::int<>2 then raise exception 'PIN reset failed to unlock/version credentials'; end if;
 begin
  perform public.authorize_student_session('a1000000-0000-4000-8000-000000000003',1,'a2000000-0000-4000-8000-000000000001');
  raise exception 'Reset race accepted stale login version';
 exception when insufficient_privilege then null; end;
 begin
  perform public.authorize_student_session('a1000000-0000-4000-8000-000000000003',2,'a2000000-0000-4000-8000-000000000002');
  raise exception 'Session belonging to another student authorized';
 exception when insufficient_privilege then null; end;
end $$;
select public.authorize_student_session('a1000000-0000-4000-8000-000000000003',2,'a2000000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated","session_id":"a2000000-0000-4000-8000-000000000001","app_metadata":{"account_kind":"student","student_session_version":1}}',true);
select set_config('request.method','GET',true);
select api_private.enforce_request_budget();
select set_config('request.method','POST',true);
select api_private.enforce_request_budget();
do $$ begin
 if exists(select 1 from public.staff_members) then raise exception 'Student can read other staff memberships'; end if;
 begin perform count(*) from student_private.credentials; raise exception 'Student read PIN hashes'; exception when insufficient_privilege then null; end;
 begin perform public.list_staff_directory(); raise exception 'Student read staff directory'; exception when insufficient_privilege then null; end;
 begin perform public.update_library_student('a1000000-0000-4000-8000-000000000003','Forged','',''); raise exception 'Student changed staff profile'; exception when insufficient_privilege then null; end;
end $$;
-- A real Auth session refreshed from an old credential is not on the allowlist.
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated","session_id":"a2000000-0000-4000-8000-000000000003","app_metadata":{"account_kind":"student","student_session_version":2}}',true);
do $$ begin
 begin perform api_private.enforce_request_budget(); raise exception 'Unapproved refreshed session admitted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000005","role":"authenticated","user_metadata":{"account_kind":"student","student_session_version":2}}',true);
select set_config('request.method','GET',true);
do $$ begin
 begin perform api_private.enforce_request_budget(); raise exception 'Legacy/user metadata account admitted on GET'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
do $$ begin
 begin perform public.set_staff_access('internal-one@example.invalid','librarian'); raise exception 'Student promoted to staff'; exception when insufficient_privilege then null; end;
end $$;
select public.set_circulation_borrower_eligibility('a1000000-0000-4000-8000-000000000003',false);
select public.set_circulation_borrower_eligibility('a1000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated","session_id":"a2000000-0000-4000-8000-000000000001","app_metadata":{"account_kind":"student"}}',true);
do $$ begin
 begin perform api_private.enforce_request_budget(); raise exception 'Eligibility restoration resurrected old session'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role service_role;
select public.authorize_student_session('a1000000-0000-4000-8000-000000000003',2,'a2000000-0000-4000-8000-000000000001');
set local role authenticated;
select public.reset_library_student_pin('a1000000-0000-4000-8000-000000000003','9876');
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated","session_id":"a2000000-0000-4000-8000-000000000001","app_metadata":{"account_kind":"student"}}',true);
do $$ begin
 begin perform api_private.enforce_request_budget(); raise exception 'PIN reset resurrected old session'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select request_count from api_private.request_budgets where user_id='a1000000-0000-4000-8000-000000000003')<>1 then raise exception 'Student GET/write budget incorrect'; end if;
end $$;
-- Trusted staff revocation takes effect immediately despite an unexpired JWT.
delete from public.staff_members where user_id='a1000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin perform api_private.enforce_request_budget(); raise exception 'Revoked staff admitted'; exception when insufficient_privilege then null; end;
end $$;
rollback;
