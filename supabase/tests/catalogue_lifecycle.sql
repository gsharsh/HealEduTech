-- Rollback-only synthetic lifecycle regression checks; never requires hosted data.
begin;
insert into auth.users(id,email) values
 ('93000000-0000-4000-8000-000000000001','lifecycle-staff@example.invalid'),
 ('93000000-0000-4000-8000-000000000002','lifecycle-reader@example.invalid'),
 ('93000000-0000-4000-8000-000000000003','lifecycle-outsider@example.invalid'),
 ('93000000-0000-4000-8000-000000000004','lifecycle-borrower@example.invalid');
insert into public.staff_members(user_id,role) values('93000000-0000-4000-8000-000000000001','librarian');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.add_catalogue_book('94000000-0000-4000-8000-000000000001','Lifecycle','Vòng đời','','bilingual','stories','','',2,' Kệ A ',' Mild peril ',' Có nguy hiểm ');
select public.add_catalogue_book('94000000-0000-4000-8000-000000000001','Lifecycle','Vòng đời','','bilingual','stories','','',2,'Kệ A','Mild peril','Có nguy hiểm');
do $$ begin
 if (public.catalogue_features()->>'version')::int<>2 then raise exception 'Wrong capability version'; end if;
 begin
  perform public.add_catalogue_book('94000000-0000-4000-8000-000000000001','Lifecycle','Vòng đời','','bilingual','stories','','',2,'Kệ A','Changed','Có nguy hiểm');
  raise exception 'Conflicting retry accepted';
 exception when unique_violation then null; end;
 begin
  perform public.update_catalogue_book('94000000-0000-4000-8000-000000000001','Bad','Vòng đời','','bilingual','stories','','',2,'Kệ A',repeat('đ',501),'');
  raise exception 'Overlong warning accepted';
 exception when invalid_parameter_value then null; end;
 if (select title_en from public.books where id='94000000-0000-4000-8000-000000000001')<>'Lifecycle' then raise exception 'Failed update was not atomic'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
insert into public.reading_records(user_id,book_id,status) values('93000000-0000-4000-8000-000000000002','94000000-0000-4000-8000-000000000001','currently_reading');
reset role;
-- Build the exact snapshot as owner, then exercise the public staff RPC.
update public.circulation_policy set enabled=true,max_active_loans=5;
select set_config('test.copy',(select min(id::text) from public.book_copies where book_id='94000000-0000-4000-8000-000000000001'),true);
select set_config('test.snapshot',(select catalogue_private.book_snapshot(b)::text from public.books b where id='94000000-0000-4000-8000-000000000001'),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.register_circulation_borrower('93000000-0000-4000-8000-000000000004','Lifecycle borrower');
select public.checkout_circulation_copy('95000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000004',current_setting('test.copy')::uuid,current_date+7);
select public.set_catalogue_book_archived('94000000-0000-4000-8000-000000000001',true,current_setting('test.snapshot')::jsonb);
-- Recorded retries survive archival; fresh requests do not.
select public.checkout_circulation_copy('95000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000004',current_setting('test.copy')::uuid,current_date+7);
do $$ begin
 begin
  perform public.checkout_circulation_copy('95000000-0000-4000-8000-000000000002','93000000-0000-4000-8000-000000000004',current_setting('test.copy')::uuid,current_date+7);
  raise exception 'Archived title accepted new checkout';
 exception when object_not_in_prerequisite_state then null; end;
end $$;
select public.resolve_circulation_loan('95000000-0000-4000-8000-000000000003',(select id from public.loans where request_id='95000000-0000-4000-8000-000000000001'),'returned','usable');
do $$ begin
 if (select count(*) from public.book_copies where book_id='94000000-0000-4000-8000-000000000001')<>2 then raise exception 'Archive deleted copies'; end if;
 if exists(select 1 from public.search_books('Lifecycle') where id='94000000-0000-4000-8000-000000000001') then raise exception 'Search exposed archive'; end if;
 begin
  perform public.set_catalogue_book_archived('94000000-0000-4000-8000-000000000001',false,current_setting('test.snapshot')::jsonb);
  raise exception 'Stale snapshot accepted';
 exception when sqlstate 'PT409' then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000004","role":"authenticated"}',true);
do $$ begin
 if not exists(select 1 from public.books where id='94000000-0000-4000-8000-000000000001') then raise exception 'Past borrower lost archived metadata'; end if;
 if not exists(select 1 from public.list_my_loans() where copy_id=current_setting('test.copy')::uuid and book_copies->'books'->>'title_en'='Lifecycle') then raise exception 'Archived loan disappeared from borrower history'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 if not exists(select 1 from public.books where id='94000000-0000-4000-8000-000000000001') then raise exception 'Reader lost history metadata'; end if;
end $$;
insert into public.reading_records(user_id,book_id,status,reflection) values('93000000-0000-4000-8000-000000000002','94000000-0000-4000-8000-000000000001','finished','Done')
 on conflict(user_id,book_id) do update set status=excluded.status,reflection=excluded.reflection;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
do $$ begin
 if exists(select 1 from public.books where id='94000000-0000-4000-8000-000000000001') then raise exception 'Outsider saw archived title'; end if;
 begin
  insert into public.reading_records(user_id,book_id,status) values('93000000-0000-4000-8000-000000000003','94000000-0000-4000-8000-000000000001','currently_reading');
  raise exception 'Fresh archived reading accepted';
 exception when object_not_in_prerequisite_state then null; end;
 begin
  perform public.set_catalogue_book_archived('94000000-0000-4000-8000-000000000001',false,current_setting('test.snapshot')::jsonb);
  raise exception 'Learner restored title';
 exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
 if exists(select 1 from public.books where id='94000000-0000-4000-8000-000000000001') then raise exception 'Anonymous archive access'; end if;
 if exists(select 1 from public.book_availability where book_id='94000000-0000-4000-8000-000000000001') then raise exception 'Anonymous availability exposed archived ID'; end if;
 if has_function_privilege('anon','public.set_catalogue_book_archived(uuid,boolean,jsonb)','EXECUTE') then raise exception 'Anonymous archive mutation'; end if;
end $$;
reset role;
select set_config('test.snapshot',(select catalogue_private.book_snapshot(b)::text from public.books b where id='94000000-0000-4000-8000-000000000001'),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"93000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.set_catalogue_book_archived('94000000-0000-4000-8000-000000000001',false,current_setting('test.snapshot')::jsonb);
reset role;
select set_config('test.snapshot',(select catalogue_private.book_snapshot(b)::text from public.books b where id='94000000-0000-4000-8000-000000000001'),true);
set local role authenticated;
select public.remove_unused_catalogue_book('94000000-0000-4000-8000-000000000001',current_setting('test.snapshot')::jsonb);
do $$ begin
 if not exists(select 1 from public.books where id='94000000-0000-4000-8000-000000000001' and archived_at is not null) then raise exception 'Legacy remove did not archive'; end if;
end $$;
rollback;
