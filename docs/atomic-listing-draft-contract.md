# Atomic listing-draft creation: implementation contract

Status: client adapter and unit tests exist on the protected development branch. The live form intentionally remains preview-only: no SQL function is installed in the live Supabase project, and the listing schema is not deployed.

## Required server contract

Implement `public.create_listing_draft(...)` as one database transaction, callable only by `authenticated`:

- Derive owner exclusively from `auth.uid()`; never accept owner ID or status from input.
- Require an existing authenticated profile (or create one through a separately reviewed profile-bootstrap flow).
- Resolve category by stable slug and require it to be active.
- Validate title, description, location, offered item, and 1–5 wanted items on the server.
- Create listing with status `draft`, unpublished timestamps, and no caller-controlled status.
- Insert wants and cash terms in the same transaction; any failure rolls back the entire draft.
- The form accepts toman; the client converts the validated integer amount to rial (`× 10`) before calling the RPC. The database stores `currency_code='IRR'` and `amount_minor` as integer rials. The RPC accepts only positive integer rials for non-`none` directions.
- Revoke direct client INSERT on listings, listing_wants, and listing_cash_terms when the RPC is ready; grant EXECUTE only to authenticated. Test function ownership, SECURITY DEFINER search_path, and explicit auth.uid() checks.
- Add adversarial tests for anon, user A, user B, inactive category, 0/6 wants, forged owner/status, malformed cash terms, and rollback on child-row failure.

## Current blocker found

The initial phase-1 draft granted direct INSERT on parent and child tables. The new draft migration revokes those client INSERT paths and routes creation through a public SECURITY INVOKER wrapper that calls a non-exposed `kala_private` SECURITY DEFINER implementation. The implementation pins an empty search_path, explicitly checks `auth.uid()`, requires a pre-existing profile, resolves only active category slugs, validates all inputs server-side, sets status to `draft`, and writes listing/wants/cash terms in one transaction. The first-admin and profile-bootstrap flows remain separate; users without a profile cannot create a draft.

## Database implementation and tests

- Draft SQL: `supabase/drafts/20261222001000_atomic_listing_draft.sql`.
- Disposable SQL test: `scripts/sql-test/atomic-listing-draft.sql`.
- The phase-one schema now includes `offered_item`; description is optional (up to 3,000 chars), and province/city limits align with the form.
- The SQL test covers anon execute denial, direct INSERT denial, A/B isolation, missing profile, inactive category, 0/6 wants, malformed cash terms, and rollback when a child insert fails.
- This is still draft-only; compile and behavioral CI must pass before any live schema change.

## Profile bootstrap after Auth

- New client adapter: `src/services/profiles.js`.
- It calls `auth.getUser()` and derives the profile primary key only from the verified Auth user.
- It inserts only `id` and a validated display name; it never accepts a caller-provided user ID or role.
- The existing `profiles_owner_insert` RLS policy requires `auth.uid() = id`; the current schema grants only the profile columns needed for this insert.
- A duplicate-key response is treated as a concurrent first-login/profile creation and does not overwrite the existing profile.
- Profile bootstrap is wired to the current Auth-state callback and account UI. A missing display name requires a user-provided name; Google metadata is only a suggested display name, not a trusted identity/role claim. Auth provider sign-in is still unavailable until the provider and exact redirect URLs are configured.

## Client adapter

`src/services/listing-drafts.js` validates locally, confirms a signed-in user via Auth, and invokes exactly one RPC. It does not write tables directly, and it does not send owner_id or status. It is intentionally not wired into the live UI until the server function and required schema are installed and verified in a non-production environment, then explicitly enabled.
