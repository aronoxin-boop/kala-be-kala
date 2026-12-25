# Listing media frontend integration contract v1

Date: 2026-12-26
Branch: `architecture/blueprint-v1`
Status: implementation contract; no live deployment or Supabase mutation.

## Current frontend state (verified)

The current `index.html` form is preview-only:
- It validates and serializes the listing form.
- It prepares media in the browser and keeps prepared files in an in-memory queue.
- It displays the explicit message that prepared files are not uploaded to the server.
- On submit it builds a preview and says the information has not been saved or published.

There is no listing-create service in `src/services` in the reviewed branch, and the submit handler does not call a listing insert, upload reservation, Storage upload, or media finalization function. Therefore, the existing Edge Functions must not be wired to the form in isolation: the listing parent row and its draft ownership lifecycle must exist first.

## Supported server contract

The reviewed server-side listing media flow uses:
- Private Storage bucket: `listing-media`.
- Edge Function: `reserve-listing-media-upload`.
- Storage object upload under the server-returned path.
- Edge Function: `finalize-listing-media`.
- A draft parent row in `listings` owned by the authenticated user.
- Media metadata rows in `listing_media`, with server-controlled status and sort order.

The server allowlist is deliberately limited to:
- Images: `image/jpeg`, `image/png`, `image/webp`.
- Videos: `video/mp4`, `video/webm`.
- Maximum 50 MiB per file; maximum 8 media entries per listing; aggregate quota is enforced by reservation RPCs.

The browser's broader signature recognition is not an upload promise. Formats such as HEIC/HEIF, AVIF, TIFF, DNG, MOV, M4V, and 3GP must be converted to a supported format or rejected before upload. Do not silently pass a format that the server rejects.

## Required frontend sequence

1. **Authenticate.** Obtain the current Supabase session. If no valid user session exists, stop before creating a draft or reserving storage. The browser must never send a client-chosen owner UUID.
2. **Create or reuse a draft listing.** Persist validated listing fields in a draft row. Obtain its canonical UUID from the database response. The database must derive `owner_id` from the authenticated identity or enforce it with RLS; never trust an owner ID from the form.
3. **Reserve each media item.** Call `reserve-listing-media-upload` with the draft listing UUID and the prepared file's declared MIME type and byte size. The Edge Function validates the JWT and derives the owner and storage path. Do not construct storage paths in the browser.
4. **Upload to private Storage.** Use the authenticated Supabase client and the exact returned path in `listing-media`. Do not use a public bucket, a service-role key, an arbitrary path, or client overwrite/upsert. Keep the reservation response and upload result associated with the same queue item.
5. **Finalize each item.** Call `finalize-listing-media` with listing UUID, exact returned path, and stable sort order. The server independently checks owner, draft state, path, object existence, byte size, MIME metadata, and file header before creating ready metadata.
6. **Reconcile state.** Mark the queue item uploaded only after finalization returns success. A successful Storage upload without successful finalization is an orphan/pending item, not a ready media item. Show a safe retry/removal action and let the cleanup worker reconcile abandoned reservations.
7. **Publish only when ready.** Keep the listing in draft state until all intended media items are finalized and all listing fields pass validation. Publish through a separate authenticated server/database operation that rechecks ownership, draft status, moderation requirements, and media readiness atomically.
8. **Deliver media.** Read media only through the approved delivery function and short-lived signed URLs after the listing becomes publicly visible. Never render a raw Storage path as a public URL.

## Failure and retry rules

- A reservation failure must not trigger a Storage upload.
- A Storage upload failure leaves the item retryable only if the reservation remains valid; otherwise obtain a fresh reservation.
- A finalization failure must never be shown as success. Do not blindly upload again to the same path or use upsert; inspect/reconcile the reservation and object state first.
- If the user removes a queued item, prevent any later async completion from re-adding it to the UI.
- If the user abandons the draft, keep it private and let a server-owned cleanup/expiry process remove unused objects and reservations.
- Use bounded concurrency (prefer the existing serial media task queue initially) and surface per-file outcomes. Do not upload all eight large files concurrently by default.
- Never put access tokens, signed URLs, private object paths, or raw server errors in local draft persistence or analytics.
- Do not persist a "published" state in browser storage; reload canonical state from the server.

## Required implementation prerequisites

Before wiring the form submit:
- Implement and test a `listings` draft-creation service and its RLS/SQL contract.
- Verify that the exact reservation and finalization Edge Function names, request fields, response shapes, and Storage policies agree across the client, functions, and SQL drafts.
- Add a dedicated media upload service with injected Supabase client and deterministic tests for reservation, upload, finalization, cancellation, retry, and partial failure.
- Add integration tests for user A versus user B, expired reservations, quota races, duplicate finalize, missing object, MIME mismatch, and publish-with-pending-media.
- Add a publish operation that atomically verifies all media metadata is ready.
- Align browser format preparation with the server allowlist and test real File/Blob inputs.

## Release boundary

This document does not claim that listing creation, upload, finalization, or publishing currently works end-to-end. The current UI remains a local preview workflow until the prerequisites above are implemented and tested. No production Supabase state was read or changed as part of this repository review.
