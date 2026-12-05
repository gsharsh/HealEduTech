-- Staff archive search is separate from public discovery.
begin;
create function public.staff_search_archived_books(p_query text)
returns setof public.books
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  normalized_query text;
begin
  if not exists(select 1 from public.staff_members where user_id=(select auth.uid())) then
    raise exception 'Staff access required' using errcode='42501';
  end if;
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
    where b.archived_at is not null and (normalized_query = ''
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

revoke all on function public.staff_search_archived_books(text) from public, anon;
grant execute on function public.staff_search_archived_books(text) to authenticated;


notify pgrst, 'reload schema';
commit;
