-- Apply after Location; keep every copy and all historical references.
begin;
alter table public.books
 add column content_warning_en text not null default '' check(char_length(content_warning_en)<=500),
 add column content_warning_vi text not null default '' check(char_length(content_warning_vi)<=500),
 add column archived_at timestamptz;
create schema catalogue_private;
revoke all on schema catalogue_private from public;
grant usage on schema catalogue_private to anon,authenticated;
create function catalogue_private.can_read_history(p_book_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
 exists(select 1 from public.staff_members where user_id=auth.uid())
 or exists(select 1 from public.reading_records where user_id=auth.uid() and book_id=p_book_id)
 or exists(select 1 from public.loans l join public.book_copies c on c.id=l.copy_id
 where l.borrower_user_id=auth.uid() and c.book_id=p_book_id));
$$;
revoke all on function catalogue_private.can_read_history(uuid) from public;
grant execute on function catalogue_private.can_read_history(uuid) to anon,authenticated;
drop policy public_catalogue on public.books;
create policy public_catalogue on public.books for select to anon,authenticated
 using(archived_at is null or catalogue_private.can_read_history(id));
-- Retain the security-invoker view and narrow privileged aggregate helper.
create or replace function circulation_private._book_availability()
returns table(book_id uuid,total_copies integer,available_copies integer)
language sql stable security definer set search_path='' as $$
select b.id as book_id,count(c.id)::integer as total_copies,
 count(c.id) filter(where c.condition='usable' and l.id is null)::integer as available_copies
from public.books b
left join public.book_copies c on c.book_id=b.id
left join public.loans l on l.copy_id=c.id and l.resolved_at is null
where b.archived_at is null or catalogue_private.can_read_history(b.id)
group by b.id;
$$;
create function public.catalogue_features() returns jsonb language sql stable set search_path='' as $$
 select '{"location":true,"content_warnings":true,"archive":true,"version":2}'::jsonb;
$$;
revoke all on function public.catalogue_features() from public;
grant execute on function public.catalogue_features() to anon,authenticated;

create function public.add_catalogue_book(
 p_id uuid,p_title_en text,p_title_vi text,p_author text,p_language text,p_topic text,
 p_description_en text,p_description_vi text,p_copy_count integer,p_location text,
 p_content_warning_en text,p_content_warning_vi text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare b public.books;
begin
 if not exists(select 1 from public.staff_members where user_id=auth.uid()) then
  raise exception 'Staff access required' using errcode='42501'; end if;
 if p_content_warning_en is null or p_content_warning_vi is null
 or char_length(trim(p_content_warning_en))>500 or char_length(trim(p_content_warning_vi))>500 then
  raise exception 'Content warnings must be 500 characters or fewer' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,7));
 select * into b from public.books where id=p_id for update;
 if found and (b.content_warning_en is distinct from trim(p_content_warning_en)
 or b.content_warning_vi is distinct from trim(p_content_warning_vi) or b.archived_at is not null) then
  raise exception 'Book request conflicts with an existing book' using errcode='23505'; end if;
 perform public.add_book_with_copies(p_id,p_title_en,p_title_vi,p_author,p_language,p_topic,
 p_description_en,p_description_vi,p_copy_count,p_location);
 update public.books set content_warning_en=trim(p_content_warning_en),content_warning_vi=trim(p_content_warning_vi) where id=p_id;
 return p_id;
end; $$;
create function public.update_catalogue_book(
 p_id uuid,p_title_en text,p_title_vi text,p_author text,p_language text,p_topic text,
 p_description_en text,p_description_vi text,p_total_copies integer,p_location text,
 p_content_warning_en text,p_content_warning_vi text)
returns uuid language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.staff_members where user_id=auth.uid()) then
  raise exception 'Staff access required' using errcode='42501'; end if;
 if p_content_warning_en is null or p_content_warning_vi is null
 or char_length(trim(p_content_warning_en))>500 or char_length(trim(p_content_warning_vi))>500 then
  raise exception 'Content warnings must be 500 characters or fewer' using errcode='22023'; end if;
 perform public.set_book_copy_count(p_id,p_title_en,p_title_vi,p_author,p_language,p_topic,
 p_description_en,p_description_vi,p_total_copies,p_location);
 update public.books set content_warning_en=trim(p_content_warning_en),content_warning_vi=trim(p_content_warning_vi) where id=p_id;
 return p_id;
end; $$;
revoke all on function public.add_catalogue_book(uuid,text,text,text,text,text,text,text,integer,text,text,text) from public,anon;
grant execute on function public.add_catalogue_book(uuid,text,text,text,text,text,text,text,integer,text,text,text) to authenticated;
revoke all on function public.update_catalogue_book(uuid,text,text,text,text,text,text,text,integer,text,text,text) from public,anon;
grant execute on function public.update_catalogue_book(uuid,text,text,text,text,text,text,text,integer,text,text,text) to authenticated;

create function catalogue_private.book_snapshot(p_book public.books) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('title_en',p_book.title_en,'title_vi',p_book.title_vi,'author',p_book.author,
 'language',p_book.language,'topic',p_book.topic,'description_en',p_book.description_en,'description_vi',p_book.description_vi,
 'cover_url',coalesce(p_book.cover_url,''),'location',p_book.location,
 'content_warning_en',p_book.content_warning_en,'content_warning_vi',p_book.content_warning_vi,
 'archived_at',p_book.archived_at,'total_copies',(select count(*) from public.book_copies where book_id=p_book.id));
$$;
revoke all on function catalogue_private.book_snapshot(public.books) from public,anon,authenticated;
create function public.set_catalogue_book_archived(p_book_id uuid,p_archived boolean,p_expected jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 b public.books;
 expected_keys text[] := array['title_en','title_vi','author','language','topic',
  'description_en','description_vi','cover_url','location','content_warning_en',
  'content_warning_vi','archived_at','total_copies'];
begin
 perform circulation_private.require_staff();
 if p_book_id is null or p_archived is null or p_expected is null or jsonb_typeof(p_expected)<>'object' then
  raise exception 'Book, archive state and confirmed details are required' using errcode='22023'; end if;
 if not(p_expected ?& expected_keys) or p_expected - expected_keys <> '{}'::jsonb
 or exists(select 1 from jsonb_each(p_expected) e where e.key not in ('total_copies','archived_at') and jsonb_typeof(e.value)<>'string')
 or jsonb_typeof(p_expected->'total_copies') is distinct from 'number'
 or p_expected->>'total_copies' !~ '^[0-9]+$'
 or jsonb_typeof(p_expected->'archived_at') not in ('null','string') then
  raise exception 'The confirmed book details have an invalid shape' using errcode='22023'; end if;
 select * into b from public.books where id=p_book_id for update;
 if not found then return false; end if;
 if jsonb_typeof(p_expected->'archived_at')='string' then
  begin
   p_expected:=jsonb_set(p_expected,'{archived_at}',to_jsonb((p_expected->>'archived_at')::timestamptz));
  exception when invalid_datetime_format or datetime_field_overflow then
   raise exception 'Invalid archive timestamp' using errcode='22023';
  end;
 end if;
 if catalogue_private.book_snapshot(b) is distinct from p_expected then
  raise exception 'The book changed. Refresh its details and confirm again.' using errcode='PT409'; end if;
 update public.books set archived_at=case when p_archived then coalesce(archived_at,now()) else null end where id=p_book_id;
 return true;
end; $$;
revoke all on function public.set_catalogue_book_archived(uuid,boolean,jsonb) from public,anon;
grant execute on function public.set_catalogue_book_archived(uuid,boolean,jsonb) to authenticated;

create or replace function public.remove_unused_catalogue_book(p_book_id uuid,p_expected jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare b public.books; full_expected jsonb; k text;
begin
 perform circulation_private.require_staff();
 if p_book_id is null or p_expected is null or jsonb_typeof(p_expected)<>'object' then
  raise exception 'Confirmed details are required' using errcode='22023'; end if;
 select * into b from public.books where id=p_book_id for update;
 if not found then return false; end if;
 full_expected:=p_expected;
 foreach k in array array['location','content_warning_en','content_warning_vi'] loop
  if not(full_expected ? k) then
   if to_jsonb(b)->>k <> '' then raise exception 'Book changed. Refresh before archiving.' using errcode='PT409'; end if;
   full_expected:=full_expected||jsonb_build_object(k,'');
  end if;
 end loop;
 if not(full_expected ? 'archived_at') then
  if b.archived_at is not null then raise exception 'Book changed. Refresh before archiving.' using errcode='PT409'; end if;
  full_expected:=full_expected||jsonb_build_object('archived_at',null);
 end if;
 return public.set_catalogue_book_archived(p_book_id,true,full_expected);
end; $$;

create function catalogue_private.guard_reading_archive() returns trigger
language plpgsql security definer set search_path='' as $$
declare archived timestamptz;
begin
 if exists(select 1 from public.reading_records where user_id=new.user_id and book_id=new.book_id) then return new; end if;
 select archived_at into archived from public.books where id=new.book_id for share;
 if archived is not null then raise exception 'Archived books cannot be added to reading' using errcode='55000'; end if;
 return new;
end; $$;
revoke all on function catalogue_private.guard_reading_archive() from public,anon,authenticated;
create trigger reading_records_archive_guard before insert or update of book_id,user_id on public.reading_records
 for each row execute function catalogue_private.guard_reading_archive();

create or replace function circulation_private._checkout_circulation_copy(p_request_id uuid, p_borrower_user_id uuid, p_copy_id uuid, p_due_date date)
returns public.loans language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor_id uuid;
  result public.loans;
  policy_row public.circulation_policy;
  copy_condition text;
  parent_id uuid;
  parent_archived timestamptz;
  checkout_payload jsonb;
begin
  actor_id := circulation_private.require_staff();
  if p_request_id is null or p_borrower_user_id is null or p_copy_id is null or p_due_date is null then
    raise exception 'Request, borrower, copy and due date are required' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));

  checkout_payload := jsonb_build_object('borrower_user_id', p_borrower_user_id, 'copy_id', p_copy_id, 'due_date', p_due_date);

  select * into result from public.loans where request_id = p_request_id;
  if result.id is not null then
    if result.borrower_user_id <> p_borrower_user_id or result.copy_id <> p_copy_id or result.due_date <> p_due_date then
      raise exception 'Checkout request conflicts with an existing request' using errcode = '23505';
    end if;
    return result;
  end if;
  if exists (select 1 from public.circulation_events where request_id = p_request_id) then
    raise exception 'Request id was already used by another circulation action' using errcode = '23505';
  end if;

  select * into policy_row from public.circulation_policy where id = 1 for update;
  if not policy_row.enabled then
    raise exception 'Circulation is not enabled' using errcode = '55000';
  end if;

  perform 1 from public.circulation_borrowers where user_id = p_borrower_user_id and eligible for update;
  if not found then
    raise exception 'Borrower is not eligible' using errcode = '42501';
  end if;

  -- Parent before copy: archive and checkout serialize here. Retry returned above.
  select book_id into parent_id from public.book_copies where id=p_copy_id;
  if parent_id is null then raise exception 'Copy not found' using errcode='23503'; end if;
  select archived_at into parent_archived from public.books where id=parent_id for update;
  if parent_archived is not null then raise exception 'Archived books cannot be borrowed' using errcode='55000'; end if;
  select condition into copy_condition from public.book_copies where id = p_copy_id for update;
  if copy_condition is null then
    raise exception 'Copy not found' using errcode = '23503';
  end if;
  if copy_condition <> 'usable' then
    raise exception 'Copy is not usable' using errcode = '55000';
  end if;
  if p_due_date < ((now() at time zone policy_row.timezone)::date) then
    raise exception 'Due date cannot be before today' using errcode = '22023';
  end if;
  if (select count(*) from public.loans where borrower_user_id = p_borrower_user_id and resolved_at is null) >= policy_row.max_active_loans then
    raise exception 'Borrower has reached the active loan limit' using errcode = '55000';
  end if;

  insert into public.loans(request_id, borrower_user_id, copy_id, due_date, checked_out_by)
  values (p_request_id, p_borrower_user_id, p_copy_id, p_due_date, actor_id)
  returning * into result;
  insert into public.circulation_events(request_id, loan_id, event_type, actor_user_id, payload)
  values (p_request_id, result.id, 'checkout', actor_id, checkout_payload);
  return result;
end;
$$;


create or replace function public.search_books(p_query text)
returns setof public.books
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  normalized_query text;
begin
  normalized_query := replace(
    lower(extensions.unaccent(
      'extensions.unaccent'::regdictionary,
      lower(coalesce(trim(p_query), ''))
    )),
    'đ',
    'd'
  );

  if char_length(normalized_query) > 100 then
    raise exception 'Search query must be 100 characters or fewer'
      using errcode = '22023';
  end if;

  return query
    select b.*
    from public.books as b
    where b.archived_at is null and (normalized_query = ''
      or position(
        normalized_query in replace(
          lower(extensions.unaccent(
            'extensions.unaccent'::regdictionary,
            lower(coalesce(b.title_en, ''))
          )),
          'đ',
          'd'
        )
      ) > 0
      or position(
        normalized_query in replace(
          lower(extensions.unaccent(
            'extensions.unaccent'::regdictionary,
            lower(coalesce(b.title_vi, ''))
          )),
          'đ',
          'd'
        )
      ) > 0
      or position(
        normalized_query in replace(
          lower(extensions.unaccent(
            'extensions.unaccent'::regdictionary,
            lower(coalesce(b.author, ''))
          )),
          'đ',
          'd'
        )
      ) > 0);
end;
$$;

revoke all on function public.search_books(text) from public;
grant execute on function public.search_books(text) to anon, authenticated;

notify pgrst,'reload schema';
commit;
