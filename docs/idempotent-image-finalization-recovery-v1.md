# Idempotent image finalization and interrupted-upload recovery v1

Status: **implemented in draft branch; live deployment and real Storage integration remain pending**  
Scope: UUID listing-media image upload/finalization only. This document does not authorize a live Supabase change or deployment.

## Problem confirmed in the current draft

The current finalize-listing-media function downloads the browser-uploaded source object, sanitizes it, and uploads the sanitized bytes back to the **same Storage path** with upsert enabled. The reservation records the original source byte size, while the finalization RPC compares that value with the caller-supplied source size.

If Storage overwrite succeeds but the RPC fails, times out, or its response is lost, a retry downloads the already-sanitized object and sanitizes it again. Re-encoding is not guaranteed to be byte-stable, so the second output may differ from the first and the idempotent RPC can reject it as conflicting metadata. In-place overwrite also destroys the only retained source copy before finalization has committed.

This is a real retry/recovery gap, not merely a missing UI retry button.

## Decision: immutable source and deterministic derivative

Never overwrite the browser-uploaded source object. Keep source and processed derivative as separate private objects.

1. **Reservation**
   - Server creates the source path and a distinct derivative path; both are stored in the same reservation row.
   - Both paths are canonical, UUID-based, owner/listing-bound, and unique.
   - The browser receives only the source path and may create that object once (upsert=false). It never receives write access to the derivative path.
   - Reservation stores original MIME and exact source byte size. Derivative path is fixed for the reservation and cannot be supplied or changed by the browser.

2. **Processing**
   - Finalizer authenticates the permanent user, checks listing ownership/draft status, and loads the reservation by owner, listing, and source path.
   - If the reservation is already consumed, return the previously committed media ID and metadata (idempotent success); do not reprocess or require the source object.
   - Otherwise download and validate the immutable source, sanitize it, and compute SHA-256 and byte size over the exact derivative bytes.
   - Upload the derivative to its reserved path with upsert=false. A collision is **not** permission to overwrite. On an existing-object response, download the existing derivative and accept it only if its exact byte size and SHA-256 match the newly computed output. Any mismatch fails closed and is surfaced for controlled investigation.
   - A retry after derivative upload but before database commit reprocesses the still-preserved source, obtains the expected output, verifies the already-existing derivative, and continues.

3. **Atomic finalization**
   - Finalization RPC receives reservation identity/source path, derivative path, source size, derivative MIME/size/hash, and sort order.
   - Under row locks, it validates the live reservation, listing ownership/status, source-size contract, and that the derivative path exactly equals the server-created path stored on that reservation.
   - It verifies the derivative Storage object exists and its recorded object size matches the submitted derivative size. The hash is computed by the trusted Edge Function; it is persisted in the reservation and canonical media metadata in the same database transaction.
   - Canonical public.listing_media.storage_path points only to the immutable derivative, never the raw source.
   - Existing metadata for the same reservation returns the same media ID only when every immutable field (listing, derivative path, MIME, size, hash, sort order) matches. Conflicting retries are rejected.
   - The reservation is marked consumed in the same transaction as canonical metadata insertion. A read/status RPC for service-role use returns the committed media ID and derivative manifest for retries after the browser loses the response.

4. **Source cleanup**
   - Do not delete the source before finalization commits.
   - After a confirmed commit, attempt source deletion through Storage API. A failed deletion is harmless to delivery and is handled by a bounded, lease-token-protected cleanup queue.
   - Cleanup must never delete the derivative referenced by canonical media metadata. It must re-check reservation state and canonical references immediately before deletion.
   - Existing expired-reservation cleanup must be extended deliberately to account for both paths; no recursive or bucket-wide deletion is permitted.

## Required schema and API alignment

- Add a unique, non-null processed_storage_path (or equivalent) to each reservation; enforce canonical owner/listing/UUID path shape and prevent source/derivative equality.
- Add derivative manifest fields: processed_mime_type, processed_byte_size, processed_sha256. Use a strict lowercase 64-hex SHA-256 check.
- Store the reservation ID on canonical media metadata (unique FK) so retry status is keyed to a stable idempotency identity, not inferred from a mutable path.
- Update the canonical path constraint and insert trigger to accept only the derivative's canonical path and verify it belongs to the same owner/listing.
- Change the finalize RPC signature and grants atomically with the Edge Function. Keep RPCs in the existing intended exposure boundary and grant execution only to service_role.
- Add a narrowly scoped service-only status/read RPC. Do not expose reservation rows or derivative paths to browser clients.
- Update the orphan queue and cleanup worker to handle source and unreferenced derivative objects independently, using fencing tokens. Never let an expired-source cleanup claim race a live finalizer.
- Keep the browser upload policy restricted to source paths only. No client UPDATE, DELETE, or derivative INSERT policy.

## Failure and retry contract

| Failure point | Durable state | Expected retry behavior |
|---|---|---|
| Browser upload interrupted | Reservation only or partial source object | User may retry upload only after a server-verified object-state decision; do not assume a failed client response means no object exists |
| Source upload succeeded, response lost | Source exists, reservation remains reserved | Finalizer may continue after server validates the source object |
| Sanitization failed | Source retained; no canonical media | Return safe validation error; source remains eligible for reservation-expiry cleanup |
| Derivative upload failed before creation | Source retained; no derivative | Retry sanitization and create-only upload |
| Derivative upload succeeded, RPC not called / timed out | Source + immutable derivative; no canonical row | Re-sanitize source, verify existing derivative hash/size, then finalize |
| RPC committed, response lost | Consumed reservation + canonical media row | Status RPC returns the same media ID; no re-encoding or second media row |
| Source deletion failed after commit | Canonical derivative is ready; source remains private | Cleanup retries source deletion only |
| Derivative exists but hash differs | Source retained; no canonical row | Fail closed; never overwrite or link the unknown object |

## Required automated tests before wiring or deployment

- Same source processed twice produces a matching derivative manifest and one canonical media ID.
- Existing derivative with matching hash/size is reused without an overwrite call.
- Existing derivative with different bytes, MIME, or size is rejected and never overwritten.
- Derivative upload success followed by RPC timeout is recoverable.
- RPC commit followed by lost HTTP response returns the original media ID on retry, including when the source has already been deleted.
- A second concurrent finalizer cannot create a second media row or replace the derivative.
- A stale cleanup lease cannot delete a source/derivative claimed by a newer worker.
- Cleanup cannot delete any derivative referenced by canonical media metadata.
- Wrong owner, listing, reservation, source path, derivative path, MIME, byte size, or hash is rejected.
- Storage object existence/size checks and SHA-256 checks are tested separately; isolated PostgreSQL tests are not described as real Storage integration tests.

## Draft implementation now present

The development branch now contains the first coordinated implementation:

- `20261231000100_immutable_listing_media_finalization.sql` reserves a separate derivative path, stores the processed manifest, associates canonical media with its reservation, exposes a service-role-only reservation status RPC, and makes finalization idempotent by reservation identity plus immutable metadata.
- `reserve-listing-media-upload` creates independent source and derivative UUID paths. Only the source path is returned to the browser; the derivative path remains in the private reservation row.
- `finalize-listing-media` verifies the reservation, keeps the source untouched during processing, creates the derivative with upsert disabled, and accepts an existing derivative only after a full byte-for-byte SHA-256 match. A consumed reservation returns its already-committed media ID without downloading or re-encoding the source.
- `immutable-image-object.js` contains the create-only upload and collision verification logic. Unit tests cover initial creation, exact-match reuse, mismatched existing bytes, missing objects, and SHA-256.
- `20261231000200_listing_media_committed_source_cleanup.sql` extends the fenced cleanup queue to committed source objects and abandoned derivatives. The worker re-checks canonical media references immediately before deletion and will not remove a derivative already linked to a listing.
- The SQL test fixture now models Storage object metadata, and reservation/Storage-policy tests use separate source and derivative paths. The Storage policy test explicitly verifies that a browser cannot upload directly to the reserved derivative path.

## Remaining limits and deployment boundary

- Server-side reserve idempotency is now drafted in `20261231000300_idempotent_listing_media_reservations.sql`: the browser supplies a stable client request UUID, the Edge Function validates it, and a unique owner/listing/request-key index plus a serialized RPC returns the same reservation/path after a lost response. A consumed reservation returns its existing canonical media ID; an expired key fails closed rather than silently creating a new reservation. The durable journal service now sends this key when its state is still `prepared`. Full browser-session recovery is still not a release-ready user flow because the listing form does not yet inject the journal/service and the expired-key reset path is not implemented.
- The SQL tests use an isolated PostgreSQL fixture. They validate database constraints, reservation identity/idempotency, finalization idempotency, queue leases, and object-size metadata checks, but they are **not** a real Supabase Storage upload/download integration test.
- Source deletion is attempted immediately after commit and is also queued for bounded retry. The worker's derivative-reference guard is implemented in the Edge Function; an actual deployed Storage run remains untested.
- No live database, Storage bucket, Edge Function, secret, or Auth configuration has been changed.

Do not wire the media flow into the live listing form, deploy the Edge Functions, or apply draft SQL to either Supabase project until the deployment sequence and real Storage integration checks are completed. The current front-end remains preview-only.
