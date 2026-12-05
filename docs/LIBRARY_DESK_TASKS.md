# Library desk: lending and returns first

The approved standalone mockup places two daily tasks at the top of Library desk: **Lend a book** and **Return a book**. This implementation uses the existing circulation backend rather than the prototype's fictional records.

The global header retains both Library desk and Account. Catalogue, Students and Dashboard remain separate workspaces, reached through the single staff navigation row at the top. The duplicate Other desk tools row at the bottom has been removed. Administrator settings remain restricted to administrators.

## Release scope

This is a frontend change. It requires no database migration and is independent of the Location feature in PR #13. The standalone mockup under `outputs/borrowing-mockup` is unchanged by this implementation.

The existing staff access checks, approved lending-policy switch, borrower eligibility, centre-local due-date validation, inventory condition checks, retry-stable request IDs and refresh-after-mutation behavior remain in use. Inventory availability comes from the complete active-copy snapshot, never from the current page of loan results. Existing links into circulation, student/book filters, loan history and overdue email/contact history continue to use the same backend.

## Review and verification

Browser verification uses intercepted synthetic API data; it never creates or resolves real student loans. It covers both header links, staff-navigation destinations, loan review/cancellation, exact-copy return confirmation, damaged-copy availability, retry behavior, policy-disabled states, staff access, English/Vietnamese layout and keyboard navigation.

The production route requires an authorized staff sign-in. Verifying a public deployment or its sign-in guard alone does not verify a live borrowing transaction. Do not create production test loans simply to inspect the UI.

## Design verification

Compared `CirculationPage.tsx`, `circulation.css`, `StaffPage`, and `AppShell` with `CREAM_GLASS_DESIGN.md`, the approved borrowing mockup, and desktop/phone English lend and Vietnamese return captures under `outputs/desk-verification`. The implementation retains the cream/forest-green identity, Be Vietnam Pro, official logo, and shared rounded controls. Both task choices remain visible above the focused workspace; records follow, and the existing top staff navigation supplies Catalogue, Students and Dashboard links without a duplicate bottom row. The shared header retains both Library desk and Account. `StaffPage` reuses circulation through `deskHome`; no new identity or asset provenance is introduced. Corrected English desktop/phone captures confirm Search stays on one line. This visual comparison does not certify live transactions or replace functional test results.
