# Listing and media identity alignment

Status: partially implemented on `architecture/blueprint-v1`; draft only. No live database or production changes.

## Implemented in the isolated development branch

- `public.listing_media` uses UUID `listing_id` and keeps Storage paths private from client roles.
- UUID reservation RPC validates owner, draft state, MIME/extension, file size, per-listing file count and aggregate byte budget.
- UUID finalization RPC requires a matching unexpired reservation and a Storage object owned by the authenticated user; retries are idempotent.
- Private `listing-media` Storage policy draft restricts upload/read to the owner's draft/listing paths; no client delete/update policy and no public bucket read.
- Per-user finalization quota is implemented.
- `reserve-listing-media-upload` and `finalize-listing-media` Edge Functions validate authenticated identity and UUID path contracts.
- `get-listing-media-urls` issues short-lived (120-second) signed URLs only for ready media belonging to active, non-deleted, unexpired listings. It validates canonical owner/listing/file UUID paths against the listing owner and MIME extension, rechecks publication after URL creation, fails closed on malformed expiry metadata, and returns no Storage paths.
- Safe deletion now has owner-checked claim/finalize RPCs, a per-user quota, and an authenticated `delete-listing-media` Edge Function. Metadata is removed only after Storage is confirmed absent. If Storage removal succeeds but the HTTP response or metadata finalization fails, the row remains `deleting`; a retry checks `storage.objects` first and safely completes metadata deletion without attempting to restore a missing object.
- `src/services/listing-media.js` now speaks the UUID listing contract for upload, signed-URL retrieval and draft-media deletion. Upload failures report already-finalized media IDs and the exact next file index so retries do not duplicate the listing or completed media.
- `src/app/listing-submission-controller.js` orchestrates the real draft service and media service: it creates one unpublished draft, uploads media against the returned UUID, and can resume remaining files in the same session after a partial failure. An integration test exercises the actual service adapters together with a mocked Supabase client. The UI form is not wired to this flow yet.
- `getDraftMediaProgress` can recover an owner's existing draft and ordered, finalized media metadata after a page refresh using the authenticated user's RLS-scoped reads. It returns only media IDs, MIME/size metadata-derived progress and the next sort slot; it never exposes Storage paths. Tests reject foreign, paused/deleted, malformed or non-contiguous draft state. The original browser `File` objects cannot survive a refresh, so the user must reselect only the remaining files; automatic restoration of local file bytes is not claimed.
- Expired upload reservations now move through a bounded cleanup queue: claims use `SKIP LOCKED`, have a 10-minute lease, retry up to 20 times, and are quarantined after repeated failure. The worker validates canonical UUID paths, removes objects only through the private Storage API, handles already-absent objects idempotently, and requires a dedicated `MEDIA_CLEANUP_SECRET`.
- The cleanup worker is configured as a secret-protected internal Edge Function with JWT verification disabled only for that function. It is not scheduled or deployed; the secret and scheduler must be configured deliberately after review.
- CI tests cover schema constraints, anonymous/public media visibility, Owner A/Owner B draft isolation, private Storage RLS owner isolation, owner spoofing rejection, direct-delete denial, reservation/finalization, deletion lifecycle, quota, expired-reservation cleanup and retry-ceiling quarantine. The full isolated PostgreSQL SQL workflow passed after the RLS assertions were corrected. The media workflow has passed Deno type-check, JavaScript service tests, shared media tests and the draft-to-media integration tests.
- The delivery and deletion Edge Functions have passed Deno type-check in the media validation workflow.

These are draft assets and isolated CI results, not a deployed upload feature.

## Remaining before the listing form can use media

1. RLS coverage now verifies that paused, soft-deleted and expired listings lose anonymous media visibility, that reactivation restores it, and that owners retain private metadata visibility. Remaining: publication/unpublication race-condition tests and end-to-end signed-URL delivery tests against a configured private bucket.
2. Add endpoint-level signed-URL delivery tests against a configured private bucket, plus controller/UI wiring for the draft recovery state. The service now retrieves server-confirmed upload progress after refresh; remaining files must be reselected because browser File objects are not persisted. SQL tests exercise deletion retry after Storage removal but before metadata finalization.
3. Configure the Auth provider, exact allowed origins, private bucket and server-only secrets in a reviewed environment; none are currently provisioned by this branch.
4. Wire the HTML form to the submission controller only after the backend migration and Edge Functions are installed and verified. The current UI remains preview-only.
5. Configure a recurring cleanup schedule only after operational logs, alerts and recovery procedures are reviewed.
6. Apply migrations, provision Storage and deploy Edge Functions only after review and explicit approval.

## Canonical product identity

The product's canonical marketplace entity is `public.listings` from `supabase/drafts/phase1_core_schema.sql`.

- Listing primary key: UUID.
- Ownership: `owner_id` references `public.profiles(id)`.
- Publication lifecycle: `draft` to moderated/active states.
- Child barter terms use `listing_id uuid`.

This is also the model used by `create_listing_draft`, `src/services/listing-drafts.js`, the listing validation/controller, and `docs/database-schema-v1.md`.

## Legacy schema mismatch

The earlier media draft chain (20261222000400 through 20261222000900) was written against the pre-existing `public.ads` table:

- numeric/bigint `ads.id`
- `ad_media.ad_id bigint`
- reservation RPCs accept `p_ad_id bigint`
- Storage object paths use a numeric second path segment
- Edge Functions accept `adId` as a numeric string

That is not compatible with the canonical listings model. The current media upload service and Edge Functions therefore must not be connected to the listing form or deployed as a listing upload feature yet.

## Required alignment before activation

1. Replace the media parent relation with `listing_id uuid references public.listings(id)` and update all quota, ownership, publication-state, deletion, orphan-cleanup and finalization predicates.
2. Change reservation and delivery request contracts from `adId` to `listingId`; validate UUIDs at every boundary.
3. Change Storage paths to `<owner-uuid>/<listing-uuid>/<file-uuid>.<extension>`; enforce the exact path in SQL RLS and Edge Functions.
4. Update media tests, SQL fixtures, CI guardrails and operational docs together.
5. Keep the existing live `public.ads` table and its historical data isolated as legacy until a separately reviewed migration/data-retention plan exists. Do not silently rename, drop or repurpose it.
6. Only after isolated PostgreSQL/RLS/Storage tests pass, consider an explicitly approved live migration. Do not deploy from this branch automatically.

## Current safety posture

The browser upload orchestrator remains unconnected to the form. It validates the returned reservation path against the authenticated user, requested parent identifier, generated file UUID and MIME-derived extension before it calls Storage. This is a defense-in-depth check, not a substitute for the server and RLS checks above.

No live Supabase schema, Storage bucket, Auth provider, Edge Function, secret or production deployment is changed by this decision.


## Orphan cleanup operational guardrails

- Function: `cleanup-listing-media-orphans`; POST only, no browser Origin, header `x-cleanup-secret`.
- Required server-only values: `SUPABASE_URL`, `SUPABASE_SECRET_KEYS` (or legacy service-role key), and a high-entropy `MEDIA_CLEANUP_SECRET`. Never place the cleanup secret in frontend code or commit it.
- Maximum batch size: 30 objects per invocation; reservation expiry: 15 minutes; claim lease: 10 minutes; maximum attempts: 20.
- The worker may be invoked manually by an authorized operator during testing. Do not configure a recurring scheduler until logs, alerts, retention, and failure recovery are reviewed.
- A row in cleanup state `dead` requires operator investigation; do not delete the reservation record or Storage object manually without reconciling both.
