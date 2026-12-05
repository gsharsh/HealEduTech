# Release: catalogue book Location

This change adds an optional physical location (for example, “Shelf A, Row 2”) to the catalogue CMS and displays it in the public book details. It is one location per book title, with a 120-character limit. Existing titles begin with a blank location and show “Not set yet” / “Chưa cập nhật”. Private per-copy shelf data is unchanged.

## Required release order

**Apply the database migration before merging/deploying this pull request.** The new frontend explicitly selects `books.location` and sends `p_location` to the save functions. Merging before the database update can break catalogue loading and saving.

1. The Supabase project owner opens the HEAL production project and uses the team's normal migration process to apply only the new migration: [`20261205065332_catalogue_book_location.sql`](../supabase/migrations/20261205065332_catalogue_book_location.sql).
2. If applying manually, open **SQL Editor → New query**, paste the entire migration file and run it. It contains its own transaction and schema-cache reload. Do not rerun older migration files or run the rollback-only tests on production. Record this migration version through the team's normal migration-history process before future CLI pushes.
3. Verify the schema using the read-only query below. No student data or credentials are required.
4. Merge the pull request and let the normal Vercel deployment finish.
5. Sign in as library staff, edit a title, set Location to its real shelf location, save, reopen the editor and open that book's public information page. Confirm the value is retained. Check the Vietnamese page too. Clearing the field should restore “Not set yet” / “Chưa cập nhật”.

The project owner applies the SQL in their own account; they do not need to share a password, database connection string or secret key. GitHub PR approval alone does not apply the database update.

## Read-only schema verification

```sql
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'books'
  and column_name = 'location';

select
  to_regprocedure('public.add_book_with_copies(uuid,text,text,text,text,text,text,text,integer,text)') as add_with_location,
  to_regprocedure('public.set_book_copy_count(uuid,text,text,text,text,text,text,text,integer,text)') as edit_with_location;
```

Expect a non-null text column with a blank-string default and both function signatures present. The migration requires the existing catalogue, circulation and removal migrations already in this repository; a missing prerequisite should be resolved before deploying the frontend.

## Compatibility and rollback

The database update is additive. It preserves books, copies, reading records, loan history, existing staff permissions and the older save signatures. New saves commit location with metadata and copy counts in one transaction. A changed location invalidates a stale removal confirmation.

If the frontend must be rolled back, redeploy the previous version and leave the database migration in place. Older editors preserve saved locations. An older client cannot remove a title whose nonblank location it has not seen; use the updated CMS to confirm removal. Do not drop the new column to roll back the UI, because that would erase entered locations.

## Verification performed

- TypeScript/production build and ESLint.
- Browser checks for adding, editing, clearing and reloading location; book information empty states in English/Vietnamese; desktop/phone layout and accessibility.
- Rollback-only SQL regression in [`catalogue_location.sql`](../supabase/tests/catalogue_location.sql): permissions, trimmed Vietnamese text, retry conflicts, length validation, atomic failures, legacy edit compatibility and stale removal protection.
- Migration replay and existing access, search and teaching/removal SQL checks in an isolated embedded PostgreSQL runtime with an Auth shim. This verifies SQL behavior, not a hosted Supabase/PostgREST deployment.

Production database access was unavailable during preparation, so hosted schema application and the live staff save are the owner's release steps.
