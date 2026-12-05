begin;
insert into auth.users(id,email) values
 ('96000000-0000-4000-8000-000000000001','archive-search-staff@example.invalid'),
 ('96000000-0000-4000-8000-000000000002','archive-search-learner@example.invalid');
insert into public.staff_members(user_id,role) values('96000000-0000-4000-8000-000000000001','librarian');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"96000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.add_catalogue_book('97000000-0000-4000-8000-000000000001','Archived forest','Đường rừng','','bilingual','nature','','',1,'','','');
select public.add_catalogue_book('97000000-0000-4000-8000-000000000002','Active forest','Rừng đang dùng','','bilingual','nature','','',1,'','','');
reset role;
update public.books set archived_at=now() where id='97000000-0000-4000-8000-000000000001';
set local role authenticated;
do $$ begin
 if not exists(select 1 from public.staff_search_archived_books('duong rung') where id='97000000-0000-4000-8000-000000000001') then raise exception 'Accented archive search failed'; end if;
 if exists(select 1 from public.staff_search_archived_books('forest') where id='97000000-0000-4000-8000-000000000002') then raise exception 'Active title leaked into archive search'; end if;
 if exists(select 1 from public.search_books('forest') where id='97000000-0000-4000-8000-000000000001') then raise exception 'Archive leaked into public search'; end if;
 if exists(select 1 from public.staff_search_archived_books('%')) then raise exception 'Search treated percent as wildcard'; end if;
 begin perform public.staff_search_archived_books(repeat('a',101)); raise exception 'Overlong query accepted'; exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claims','{"sub":"96000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
do $$ begin
 begin perform public.staff_search_archived_books(''); raise exception 'Learner archive search accepted'; exception when insufficient_privilege then null; end;
end $$;
set local role anon;
do $$ begin
 if has_function_privilege('anon','public.staff_search_archived_books(text)','EXECUTE') then raise exception 'Anon archive search executable'; end if;
end $$;
rollback;
