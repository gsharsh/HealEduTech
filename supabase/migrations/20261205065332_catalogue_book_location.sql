-- Public, book-level shelf guidance; private per-copy inventory is unchanged.
-- Apply before deploying the frontend that selects location and sends p_location.
begin;

alter table public.books add column location text not null default ''
  constraint books_location_length check (char_length(location) <= 120);

-- Keep the original signatures for clients already open during rollout.
-- Wrappers commit metadata, copies and location together, under existing RLS.
create function public.add_book_with_copies(
  p_id uuid, p_title_en text, p_title_vi text, p_author text, p_language text,
  p_topic text, p_description_en text, p_description_vi text, p_copy_count integer,
  p_location text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare existing_location text;
begin
  if not exists (select 1 from public.staff_members where user_id = (select auth.uid())) then
    raise exception 'Staff access required' using errcode = '42501';
  end if;
  if p_location is null or char_length(trim(p_location)) > 120 then
    raise exception 'Location must be 120 characters or fewer' using errcode = '22023';
  end if;
  select location into existing_location from public.books where id = p_id for update;
  if found and existing_location is distinct from trim(p_location) then
    raise exception 'Book request conflicts with an existing book' using errcode = '23505';
  end if;
  perform public.add_book_with_copies(p_id,p_title_en,p_title_vi,p_author,p_language,
    p_topic,p_description_en,p_description_vi,p_copy_count);
  update public.books set location = trim(p_location) where id = p_id;
  return p_id;
end;
$$;

create function public.set_book_copy_count(
  p_id uuid, p_title_en text, p_title_vi text, p_author text, p_language text,
  p_topic text, p_description_en text, p_description_vi text, p_total_copies integer,
  p_location text
) returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.staff_members where user_id = (select auth.uid())) then
    raise exception 'Staff access required' using errcode = '42501';
  end if;
  if p_location is null or char_length(trim(p_location)) > 120 then
    raise exception 'Location must be 120 characters or fewer' using errcode = '22023';
  end if;
  perform public.set_book_copy_count(p_id,p_title_en,p_title_vi,p_author,p_language,
    p_topic,p_description_en,p_description_vi,p_total_copies);
  update public.books set location = trim(p_location) where id = p_id;
  return p_id;
end;
$$;

revoke all on function public.add_book_with_copies(uuid,text,text,text,text,text,text,text,integer,text) from public, anon;
grant execute on function public.add_book_with_copies(uuid,text,text,text,text,text,text,text,integer,text) to authenticated;
revoke all on function public.set_book_copy_count(uuid,text,text,text,text,text,text,text,integer,text) from public, anon;
grant execute on function public.set_book_copy_count(uuid,text,text,text,text,text,text,text,integer,text) to authenticated;

-- Include location in removal conflict detection. Old clients can only confirm
-- titles whose location is still blank; they cannot delete unseen location edits.
create or replace function public.remove_unused_catalogue_book(p_book_id uuid,p_expected jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  book public.books;
  snapshot jsonb;
  expected_keys text[] := array['title_en','title_vi','author','language','topic','description_en','description_vi','cover_url','total_copies'];
begin
  perform circulation_private.require_staff();
  if p_book_id is null then raise exception 'Book is required' using errcode = '22023'; end if;
  if p_expected is null or jsonb_typeof(p_expected) is distinct from 'object' then
    raise exception 'The confirmed book details are required' using errcode = '22023';
  end if;
  if p_expected ? 'location' then expected_keys := array_append(expected_keys,'location'); end if;
  if not (p_expected ?& expected_keys) or p_expected - expected_keys <> '{}'::jsonb
    or exists(select 1 from jsonb_each(p_expected) entry where entry.key <> 'total_copies' and jsonb_typeof(entry.value) <> 'string')
    or jsonb_typeof(p_expected->'total_copies') is distinct from 'number'
    or p_expected->>'total_copies' !~ '^[0-9]+$' then
    raise exception 'The confirmed book details have an invalid shape' using errcode = '22023';
  end if;
  select * into book from public.books where id = p_book_id for update;
  if not found then return false; end if;
  perform 1 from public.book_copies where book_id = p_book_id order by id for update;
  snapshot := jsonb_build_object('title_en',book.title_en,'title_vi',book.title_vi,'author',book.author,
    'language',book.language,'topic',book.topic,'description_en',book.description_en,'description_vi',book.description_vi,
    'cover_url',coalesce(book.cover_url,''),'total_copies',(select count(*) from public.book_copies where book_id = p_book_id));
  if p_expected ? 'location' then
    snapshot := snapshot || jsonb_build_object('location',book.location);
  elsif book.location <> '' then
    raise exception 'The book changed. Refresh its details and confirm removal again.' using errcode = 'PT409';
  end if;
  if snapshot is distinct from p_expected then
    raise exception 'The book changed. Refresh its details and confirm removal again.' using errcode = 'PT409';
  end if;
  if exists (select 1 from public.reading_records where book_id = p_book_id)
     or exists (select 1 from public.loans l join public.book_copies c on c.id = l.copy_id where c.book_id = p_book_id) then
    raise exception 'EVG_BOOK_HAS_HISTORY' using errcode = 'P0001';
  end if;
  delete from public.book_copies where book_id = p_book_id;
  delete from public.books where id = p_book_id;
  return true;
end;
$$;

notify pgrst, 'reload schema';
commit;
