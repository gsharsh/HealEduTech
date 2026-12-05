# Catalogue lifecycle rollout — 5 December 2026

## Production database

Target verified in Supabase Dashboard: **HealEduTech**, project `znftduqfbwfrprhawgxh`, organisation `hxzetujjrkpncpqqqvjr` (EVG HealEduTech).

The Supabase connector remained scoped to a different organisation, so the authorised migration was applied through the signed-in production SQL Editor after read-only schema/function inspection and a full rollback-only dry run. No credentials were copied or exposed.

- Location already existed, applied remotely as `20261205113224_catalogue_book_location`; it was not reapplied. The repository equivalent is `20261205065332_catalogue_book_location.sql`.
- Applied `20261205135059_catalogue_content_warnings_and_archiving` and recorded its version/name in `supabase_migrations.schema_migrations` in the same transaction.
- Applied `20261205144220_staff_archived_catalogue_search` and recorded its version/name in the same transaction.
- Used a five-second lock timeout. Function bodies entered in the dashboard use compact whitespace equivalent to the repository source. Migration-history entries contain version/name; SQL source remains in this repository.
- All 20 existing books remained. No existing book was archived or assigned a content warning during rollout.

Several older remote migrations use different timestamps from their repository equivalents. Before a future CLI push, compare **names and actual schema**, and reconcile history deliberately; do not blindly replay every unmatched timestamp.

## Behaviour

- Staff can enter optional physical Location and optional content warnings in English and Vietnamese (500 characters per warning).
- Book details show Location and content warnings. If a warning is available only in the other language, it is still displayed with a language marker.
- Archive hides a title from public browsing, related recommendations and public search, including when the browser is signed in as staff.
- Staff have separate Active books and Archived books views, with confirmation and conflict checking for Archive/Restore. Archived search is staff-only and supports accent-insensitive Vietnamese.
- Archive preserves book copies, reading records, loans and their history. Existing readers/borrowers and staff retain permitted historical metadata. New loans/new reading additions are blocked; returns and updates to existing reading records remain allowed.
- Legacy removal now archives; it never physically deletes the title or copies.
- New lending selectors omit archived inventory. Database guards enforce this even for stale clients.
- Account remains beside Library desk. Desk navigation is Borrow & return, Catalogue and Students; records/follow-up/reports live inside the desk. Administrators reach Administration through Account.

## Verification evidence

- Before applying: compared hosted policies, prerequisite signatures and function bodies with the repository. Hosted checkout lacked two stricter repository safeguards (borrower locking and past-date validation); the lifecycle replacement includes those safeguards.
- Local isolated PostgreSQL/PGlite: all 27 migrations and all 13 SQL suites passed. Minimal Auth shim; this is separate from hosted Auth verification.
- Hosted rollback-only fixture checks passed: create/update warnings and Vietnamese Location; archive/restore; recorded checkout retry; rejection of new archived loans; returning an archived book; preserved reading/history; learner/anonymous denial and hidden availability IDs. All synthetic users/books/loans/readings were rolled back.
- Hosted rollback-only archived-search check passed: accent-insensitive Vietnamese search, public exclusion, staff-only access. All synthetic fixtures were rolled back.
- Confirmed `book_availability` remains `security_invoker=true`; anonymous execution of metadata/archive mutation RPCs remains denied.
- GitHub PostgreSQL regression run on commit `0480174` passed 26-migration replay, 12 SQL suites and all 20 concurrent-client cases. Its HTTP suite then exposed a stale physical-deletion expectation; the HTTP suite has been updated for archiving and expanded to exercise named-argument lifecycle APIs.

Frontend browser, build and GitHub CI results are reported in PR #15. Production release is complete only after that PR is merged and the deployed release SHA matches the merge commit. Do not rerun the migration once its recorded version is present.

## Recovery

Restore an individual title through Archived books → Restore title. Do not drop lifecycle columns to undo an archive. If a frontend regression occurs, revert the frontend commit while retaining these additive database changes and preserved history; the legacy metadata APIs remain available. No backup/PITR subscription or automatic recovery capability is claimed by this rollout.
