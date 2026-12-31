# Listing media recovery journal v1

Status: the metadata journal, optional UUID media-service integration, and server-side idempotent reservation are implemented on `architecture/blueprint-v1`. The served form is not wired to this workflow.

## Purpose and data boundaries

The existing local listing-draft store persists source/prepared media Blobs in IndexedDB. This separate journal stores only the minimum remote upload lifecycle metadata so the client can resume an existing reservation after reload.

The journal does not store File/Blob bytes, access tokens, refresh tokens, session data, signed URLs, or secret keys. The browser's local IndexedDB is not an encrypted vault; avoid use on shared/unlocked devices.

## Identity and isolation

- Records are keyed by authenticated owner UUID, listing UUID, and stable local media item ID.
- Each item receives a client-generated UUID request key before any reservation request is sent. The reserve Edge Function validates it and passes it to a service-role-only RPC; a unique owner/listing/request-key index makes retries return the original reservation.
- The owner UUID comes from the authenticated application context, never from form input.
- Records expire 24 hours after their most recent successful journal update.
- The service derives local media IDs from absolute sort order by default; callers may pass explicit `localMediaIds` when their local queue has stable item IDs.

## State machine

`prepared → reserved → uploaded → finalized`

- `prepared`: stable client request key exists; no server reservation details are recorded.
- `reserved`: server reservation ID and exact owner/listing-scoped source path are recorded.
- `uploaded`: the private Storage upload has completed.
- `finalized`: the server returned the canonical media UUID.

Only forward transitions (or idempotent same-state updates) are accepted. The journal validates UUIDs, MIME type, byte size, sort order, owner/listing path prefix, extension, and bounded expiry.

## Service integration

When `createListingMediaService(client, { recoveryStore })` receives the durable journal:
1. It creates or resumes the journal record before remote operations.
2. It reuses a previously recorded reservation rather than requesting another one.
3. After a successful private upload, it persists `uploaded` before finalization.
4. On retry from `uploaded`, it downloads the existing immutable source and compares every byte with the selected local file before finalizing. It does not upload a second copy.
5. If a non-upsert upload reports an error (for example, a lost successful-upload response), it accepts the existing object only after the same byte-for-byte comparison.
6. It persists the finalized media UUID. A previously finalized journal entry returns that ID without another network request. If the reserve response was lost while the journal remained `prepared`, the retry sends the same request UUID; if the server already committed finalization, it returns the existing media UUID.

Any mismatch, missing object, unavailable download verification, or invalid journal state fails closed. The existing finalization RPC is retry-safe for a known reservation/path.

## Known gaps / release blockers

1. **Expired request key:** an expired reservation is returned as an explicit expired response and is never silently replaced. The UI still needs a deliberate reset/reselect path that creates a new local recovery identity when retrying after the 15-minute reservation window.
2. The served HTML form and its composition root do not yet inject the journal or UUID media service. This is still a tested service capability, not a live user-facing workflow.
3. The application should pass actual local queue IDs via `localMediaIds` when available and ensure the selected File matches the local draft's stored source/prepared file. If local bytes are missing, ask the user to reselect them; never infer or fabricate a file.
4. Add end-to-end tests for expired reservation, missing local Blob, IndexedDB quota failure, account switching, and the real Supabase Storage API. The lost-reserve-response contract has isolated service/SQL coverage but is not yet a full browser + Storage end-to-end test.
5. The service's byte-for-byte recovery check downloads the source object to the browser; this is a deliberate integrity check and has bandwidth/privacy implications. Consider a server-side verification/status endpoint before broad rollout.
6. No live Supabase schema, bucket, function, secret, Auth configuration, or deployment was changed. No real Storage integration or browser/device end-to-end test is claimed.
