-- Rollback-only: synthetic books and users never reach a hosted database.
begin;
insert into auth.users(id,email) values
 ('91000000-0000-4000-8000-000000000001','location-staff@example.invalid'),
 ('91000000-0000-4000-8000-000000000002','location-learner@example.invalid');
insert into public.staff_members(user_id,role) values
 ('91000000-0000-4000-8000-000000000001','librarian');

do $$ begin
  if has_function_privilege('anon','public.add_book_with_copies(uuid,text,text,text,text,text,text,text,integer,text)','EXECUTE')
    or has_function_privilege('anon','public.set_book_copy_count(uuid,text,text,text,text,text,text,text,integer,text)','EXECUTE') then
    raise exception 'Anonymous location mutations are exposed';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"91000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
  begin
    perform public.add_book_with_copies('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'Kệ A');
    raise exception 'Learner added a catalogue book';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_book_copy_count('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'Kệ A');
    raise exception 'Learner edited a catalogue book';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claims','{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.add_book_with_copies('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'  Kệ A, hàng 2  ');
-- An identical request can safely be retried without creating more copies.
select public.add_book_with_copies('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'Kệ A, hàng 2');
do $$ begin
  if (select location from public.books where id='92000000-0000-4000-8000-000000000001') <> 'Kệ A, hàng 2'
    or (select count(*) from public.book_copies where book_id='92000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'Creation lost the trimmed location or duplicated copies';
  end if;
  begin
    perform public.add_book_with_copies('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'Shelf B');
    raise exception 'A conflicting retry changed the location';
  exception when unique_violation then null; end;
  begin
    perform public.add_book_with_copies('92000000-0000-4000-8000-000000000002','Invalid location','Sách thử','','bilingual','stories','','',2,repeat('x',121));
    raise exception 'Overlong location was accepted';
  exception when invalid_parameter_value then null; end;
  if exists(select 1 from public.books where id='92000000-0000-4000-8000-000000000002') then
    raise exception 'Failed validation left a partial book';
  end if;
end $$;

-- A legacy edit during rollout must retain the location it does not know about.
select public.set_book_copy_count('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2);
do $$ begin
  if (select location from public.books where id='92000000-0000-4000-8000-000000000001') <> 'Kệ A, hàng 2' then
    raise exception 'Legacy update erased the location';
  end if;
  begin
    perform public.set_book_copy_count('92000000-0000-4000-8000-000000000001','Changed title','Sách thử','','bilingual','stories','','',3,repeat('x',121));
    raise exception 'Overlong location was accepted on edit';
  exception when invalid_parameter_value then null; end;
  if (select title_en from public.books where id='92000000-0000-4000-8000-000000000001') <> 'Location test'
    or (select count(*) from public.book_copies where book_id='92000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'Failed location edit left a partial metadata/inventory change';
  end if;
end $$;
select public.set_book_copy_count('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'   ');
do $$ begin
  if (select location from public.books where id='92000000-0000-4000-8000-000000000001') <> '' then
    raise exception 'Location cannot be cleared';
  end if;
end $$;
select public.set_book_copy_count('92000000-0000-4000-8000-000000000001','Location test','Sách thử','','bilingual','stories','','',2,'Shelf B');

-- A location-only edit must invalidate a previously confirmed removal.
do $$ declare snapshot jsonb := jsonb_build_object('title_en','Location test','title_vi','Sách thử','author','','language','bilingual',
  'topic','stories','description_en','','description_vi','','cover_url','','total_copies',2); begin
  begin
    perform public.remove_unused_catalogue_book('92000000-0000-4000-8000-000000000001',snapshot || '{"location":"Kệ A, hàng 2"}'::jsonb);
    raise exception 'Stale location removal was accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.remove_unused_catalogue_book('92000000-0000-4000-8000-000000000001',snapshot);
    raise exception 'A legacy client removed an unseen location';
  exception when sqlstate 'PT409' then null; end;
  if not public.remove_unused_catalogue_book('92000000-0000-4000-8000-000000000001',snapshot || '{"location":"Shelf B"}'::jsonb) then
    raise exception 'Fresh location snapshot could not archive a book';
  end if;
  if not exists(select 1 from public.books where id='92000000-0000-4000-8000-000000000001' and archived_at is not null)
    or (select count(*) from public.book_copies where book_id='92000000-0000-4000-8000-000000000001')<>2 then
    raise exception 'Location archive removed its title or inventory';
  end if;
end $$;

-- Public readers can read the new field without access to private copy data.
select public.add_book_with_copies('92000000-0000-4000-8000-000000000003','Visible location','Vị trí sách','','bilingual','stories','','',1,'Shelf C');
reset role;
set local role anon;
do $$ begin
  if (select location from public.books where id='92000000-0000-4000-8000-000000000003') <> 'Shelf C' then
    raise exception 'Public book location is unavailable';
  end if;
end $$;
rollback;
