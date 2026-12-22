# Atomic listing-draft creation: implementation contract

Status: client adapter and tests are draft-only. No SQL function is installed and the live form is not wired.

## Required server contract

Implement `public.create_listing_draft(...)` as one database transaction, callable only by `authenticated`:

- Derive owner exclusively from `auth.uid()`; never accept owner ID or status from input.
- Require an existing authenticated profile (or create one through a separately reviewed profile-bootstrap flow).
- Resolve category by stable slug and require it to be active.
- Validate title, description, location, offered item, and 1–5 wanted items on the server.
- Create listing with status `draft`, unpublished timestamps, and no caller-controlled status.
- Insert wants and cash terms in the same transaction; any failure rolls back the entire draft.
- Enforce one documented currency and unit before accepting a cash amount. The product decision remains open; do not silently assume toman vs rial.
- Revoke direct client INSERT on listings, listing_wants, and listing_cash_terms when the RPC is ready; grant EXECUTE only to authenticated. Test function ownership, SECURITY DEFINER search_path, and explicit auth.uid() checks.
- Add adversarial tests for anon, user A, user B, inactive category, 0/6 wants, forged owner/status, malformed cash terms, and rollback on child-row failure.

## Current blocker found

The existing phase-1 SQL draft grants direct INSERT on parent and child tables. The listing policy currently permits both draft and pending_review on INSERT. This is too permissive for a controlled submission workflow and allows multi-step partial writes. Do not deploy that draft unchanged or connect the form until the atomic RPC and narrowed grants/policies are reviewed and tested.

## Client adapter

`src/services/listing-drafts.js` validates locally, confirms a signed-in user via Auth, and invokes exactly one RPC. It does not write tables directly, and it does not send owner_id or status. It is intentionally not wired into the live UI until the server function exists.
