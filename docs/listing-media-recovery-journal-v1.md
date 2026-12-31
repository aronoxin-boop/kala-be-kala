# Listing media recovery journal v1

Status: local persistence foundation only; not yet connected to the upload service or server reservation RPC.

## Purpose

The existing local listing-draft store persists source/prepared media Blobs in IndexedDB. This journal adds a separate, minimal record for the remote upload lifecycle so a later integration can reconnect a local media item to its server reservation after reload.

The journal is deliberately metadata-only. It does not duplicate File/Blob bytes and does not store access tokens, refresh tokens, session data, signed URLs, or secret keys.

## Identity and isolation

- Records are keyed by authenticated owner UUID, listing UUID, and stable local media item ID.
- Each new item receives a client-generated UUID request key before any reservation request is sent.
- The request key is intended for a future idempotent server reservation contract. Until that contract is implemented, a lost reservation response can still leave an orphan reservation.
- The owner UUID is supplied by the authenticated application context, never by a listing form field.
- All records expire 24 hours after their most recent successful journal update.
- The journal is browser-profile storage, not an encrypted vault. Do not use it on a shared/unlocked device.

## State machine

`prepared → reserved → uploaded → finalized`

- `prepared`: stable client request key exists; no server reservation details are recorded.
- `reserved`: server reservation ID and exact owner/listing-scoped source path are recorded.
- `uploaded`: the private Storage upload has completed.
- `finalized`: the server returned the canonical media UUID.

Only forward transitions (or idempotent same-state updates) are accepted. The journal validates UUIDs, MIME type, byte size, sort order, owner/listing path prefix, extension, and bounded expiry before accepting a record.

## Current limitations / next integration steps

1. The new store and unit tests are committed as an isolated foundation; `listing-media.js` does not yet call it.
2. The reserve Edge Function and SQL RPC do not yet accept the stable client request key. Implement a unique owner/listing/request-key constraint and idempotent reservation return before relying on lost-response recovery.
3. The upload service must journal each transition before/after the corresponding network operation, then reconcile a `finalized` record with owner-visible `listing_media` metadata after reload.
4. The browser must match journal entries to the existing IndexedDB media queue by local media ID and verify file metadata before retrying. Missing or changed local bytes must fail closed and ask the user to reselect the file.
5. Add tests for lost reserve response, lost upload response, lost finalize response, expired reservation, missing local Blob, account switching, IndexedDB quota errors, and server-side idempotency.
6. No live Supabase schema, bucket, function, secret, or deployment was changed. No live Storage integration is claimed.
