-- Rollback-only contact history and no-email student follow-up checks.
begin;
insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values
 ('b1000000-0000-4000-8000-000000000001','contact-staff@example.invalid','{}','{"display_name":"Contact Staff"}'),
 ('b1000000-0000-4000-8000-000000000002','contact-other@example.invalid','{}','{}'),
 ('b1000000-0000-4000-8000-000000000003','internal-contact@example.invalid','{"account_kind":"student"}','{}');
insert into public.staff_members(user_id,role) values
 ('b1000000-0000-4000-8000-000000000001','librarian'),('b1000000-0000-4000-8000-000000000002','librarian');
insert into public.circulation_borrowers(user_id,display_name,registered_by)
 values('b1000000-0000-4000-8000-000000000003','No-email student','b1000000-0000-4000-8000-000000000001');
insert into public.books(id,title_en,title_vi,language,topic)
 values('b2000000-0000-4000-8000-000000000001','Follow-up test','Sách thử','bilingual','stories');
insert into public.book_copies(id,book_id,inventory_code) values
 ('b2000000-0000-4000-8000-000000000002','b2000000-0000-4000-8000-000000000001','CONTACT-001'),
 ('b2000000-0000-4000-8000-000000000003','b2000000-0000-4000-8000-000000000001','CONTACT-002');
insert into public.loans(id,request_id,borrower_user_id,copy_id,due_date,checked_out_by) values
 ('b3000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000002','b1000000-0000-4000-8000-000000000003','b2000000-0000-4000-8000-000000000002',current_date-10,'b1000000-0000-4000-8000-000000000001');
insert into public.loan_contacts(id,loan_id,actor_user_id,actor_name,contacted_at)
 values('b4000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Historical Staff',now()-interval '2 days');
select set_config('test.email_history',(select to_jsonb(c)::text from public.loan_contacts c where id='b4000000-0000-4000-8000-000000000001'),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.staff_record_student_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001','in_person');
select public.staff_record_student_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001','in_person');
select public.staff_record_student_contact('b4000000-0000-4000-8000-000000000003','b3000000-0000-4000-8000-000000000001','school');
do $$ declare item jsonb; begin
 if (public.staff_get_student('b1000000-0000-4000-8000-000000000003')->>'email') is not null then raise exception 'Internal student email exposed'; end if;
 if public.staff_record_loan_contact('b4000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001') is distinct from current_setting('test.email_history')::jsonb then raise exception 'Legacy email history changed'; end if;
 item:=public.staff_record_loan_contact('b4000000-0000-4000-8000-000000000004','b3000000-0000-4000-8000-000000000001');
 if item->>'channel'<>'email' then raise exception 'Legacy contact no longer defaults to email'; end if;
 if jsonb_array_length(public.staff_list_loan_contacts('b3000000-0000-4000-8000-000000000001'))<>4 then raise exception 'Contact retry duplicated records'; end if;
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001','school');
  raise exception 'Changed-channel retry accepted';
 exception when unique_violation then null; end;
 begin
  perform public.staff_record_loan_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001');
  raise exception 'Legacy email API accepted an in-person request ID';
 exception when unique_violation then null; end;
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000005','b3000000-0000-4000-8000-000000000001','phone');
  raise exception 'Unknown channel accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000005','b3000000-0000-4000-8000-000000000099','other');
  raise exception 'Missing loan accepted';
 exception when foreign_key_violation then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001','in_person');
  raise exception 'Different actor reused contact request';
 exception when unique_violation then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$ begin
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000005','b3000000-0000-4000-8000-000000000001','in_person');
  raise exception 'Student recorded staff follow-up';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.resolve_circulation_loan('b5000000-0000-4000-8000-000000000001','b3000000-0000-4000-8000-000000000001','returned','usable');
-- Recorded retries remain stable after a return, but no new follow-up is added.
select public.staff_record_student_contact('b4000000-0000-4000-8000-000000000002','b3000000-0000-4000-8000-000000000001','in_person');
do $$ begin
 begin
  perform public.staff_record_student_contact('b4000000-0000-4000-8000-000000000005','b3000000-0000-4000-8000-000000000001','other');
  raise exception 'New follow-up recorded after return';
 exception when object_not_in_prerequisite_state then null; end;
end $$;
reset role;
do $$ begin
 if (select channel from public.loan_contacts where id='b4000000-0000-4000-8000-000000000002')<>'in_person'
 or (select channel from public.loan_contacts where id='b4000000-0000-4000-8000-000000000003')<>'school' then raise exception 'Actual contact channel was lost'; end if;
 if (select to_jsonb(c) from public.loan_contacts c where id='b4000000-0000-4000-8000-000000000001') is distinct from current_setting('test.email_history')::jsonb then raise exception 'Email history mutated'; end if;
 if has_function_privilege('anon','public.staff_record_student_contact(uuid,uuid,text)','execute')
 or not has_function_privilege('authenticated','public.staff_record_student_contact(uuid,uuid,text)','execute')
 or has_function_privilege('anon','public.staff_record_loan_contact(uuid,uuid)','execute')
 or has_table_privilege('authenticated','public.loan_contacts','SELECT,INSERT,UPDATE,DELETE') then raise exception 'Contact ACLs changed'; end if;
end $$;
rollback;
