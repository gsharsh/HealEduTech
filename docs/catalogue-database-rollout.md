# Catalogue database rollout — staged, not applied

Prepared 5 December 2026. Do not apply to hosted Supabase until HEAL organisation access is available and the target project is verified.

## Scope
- Existing Location migration adds optional physical shelf/location information.
- New migration adds optional English/Vietnamese content warnings (500 characters each), archived_at, metadata RPCs and archive/restore RPC.
- Archive preserves inventory, loan and reading history. Public search excludes archived titles; new borrowing and new reading entries are blocked; returns and existing history remain supported.
- Legacy removal archives instead of permanently deleting.

## Apply after access is available
1. Verify HEAL project identity, current migration history, backups and staff permissions. Do not apply to another project.
2. Review/apply the existing catalogue-location migration first if it is absent.
3. Review/apply 20261205135059_catalogue_content_warnings_and_archiving.sql through the normal migration workflow. Inspect the dry-run and remote schema drift first.
4. Run supabase/tests/catalogue_lifecycle.sql against a staging copy; it rolls back fixture data. Smoke-test anon, learner and staff access, checkout, return and restore.
5. Complete and test the frontend integration before enabling the new lifecycle UI: public catalogue lists must explicitly filter archived_at IS NULL even for staff; staff management must offer active/archived views and Restore; add warning fields/display and call the new metadata RPCs. Existing Location UI activates after its schema update.
6. Release the frontend and verify live flows. Do not describe warnings/archive as live before this step.

## Validation completed
All 26 migrations replayed in isolated PGlite PostgreSQL with a minimal Supabase Auth shim. catalogue_lifecycle.sql, access.sql and search.sql passed. The lifecycle suite covers archive/restore, access/history, warning validation, checkout retries/rejection and returns. This is not hosted Supabase/PostgREST or multi-session concurrency validation. Existing hard-delete tests need their expectations updated for archive semantics before the full historical suite can pass.

The cleanup release separately tolerates a database without Location; nonblank Location values are never silently dropped. No hosted database writes were made during preparation.
