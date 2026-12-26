# Media upload security review v1

Date: 2026-12-26
Branch: `architecture/blueprint-v1`
Scope: repository review only. No live Supabase project, bucket, policy, function, or deployment was changed.

## Executive summary

The repository already contains a substantial server-mediated media workflow for both the legacy numeric `ads/ad_media` model and the newer UUID `listings/listing_media` model. It is not accurate to describe this project as having no backend upload path.

The checked-in workflow includes authenticated upload reservations, server-derived owner identity, private Storage bucket policies, per-file and per-listing limits, server-side header inspection, metadata finalization, short-lived signed delivery URLs, owner-scoped deletion, rate limits, and orphan cleanup.

However, this is a **header-validation and ownership-control workflow, not a complete hostile-file inspection pipeline**. Do not describe it as virus-scanned, fully decoded, transcoded, or safe for arbitrary public delivery.

## What is present in the branch

- Upload reservation Edge Functions verify the bearer token with Supabase Auth and derive the owner UUID from the verified user, rather than trusting a client-supplied owner ID.
- Reservation RPCs lock the parent draft, enforce up to 8 media items, a 50 MiB per-file ceiling, a 120 MiB aggregate budget, and a 15-minute reservation expiry.
- Storage policies are designed for private buckets. They restrict upload paths to the authenticated owner and a draft parent, require a valid reservation, and intentionally omit public read and client overwrite policies.
- Finalization checks the parent owner/status, path shape, Storage object existence, content-type metadata, object size, and a bounded 16-byte file header before writing metadata.
- Media delivery uses short-lived signed URLs (120 seconds) and checks publication state and ready metadata. Listing delivery also checks category policy and canonical owner/listing paths.
- Deletion uses owner-checked database claims, rate limits, Storage API removal, and retryable metadata finalization.
- Orphan cleanup uses database claim/lease workflows and removes objects through the Storage API rather than deleting Storage metadata with SQL.

These controls are valuable, but the SQL files under `supabase/drafts/` are explicitly marked **DRAFT ONLY**. Their presence in GitHub does not prove they have been applied to the connected Supabase project. Likewise, the Edge Function source and `supabase/config.toml` do not prove that the functions are deployed or that their environment secrets and bucket configuration are correct.

## Additional hardening from the 2026-12-26 repository review

The follow-up review found that the UUID listing Storage INSERT policy checked owner path and draft ownership, but did not yet require the corresponding active upload reservation. The policy now calls a narrow `public.can_upload_listing_media(text)` helper that returns only a boolean and requires:
- a verified, non-anonymous Auth identity;
- a canonical owner/listing/file UUID path;
- a matching reservation in `reserved` state that has not expired;
- a still-owned, non-deleted draft listing.

The same review found that anonymous Auth sessions were not explicitly rejected by the UUID listing draft creation RPC or the listing media reserve/finalize/delete Edge Functions. These paths now require a verified permanent Auth user; owner-only listing media metadata reads and Storage owner reads also reject anonymous Auth sessions. The browser listing-draft and listing-media services now fail fast for anonymous sessions as well, while the database and Edge Function checks remain authoritative.

Disposable SQL coverage now includes unreserved uploads, expired reservations, anonymous Auth uploads despite a valid reservation, anonymous reads of draft media metadata, and anonymous listing-draft creation. The SQL compilation workflow was reordered so the reservation table exists before the Storage policy migration and its integration test run.

**Verification status:** a source-level consistency review of these additions passed. GitHub Actions runs for SQL compilation, static checks, and media validation are still queued; no PostgreSQL or Deno test result is being claimed yet. No live Supabase project, bucket, policy, or deployed Edge Function was changed.

## Findings and remaining work

### High — uploaded content is not fully inspected

The finalizers inspect a bounded prefix (currently 16 bytes), the Storage-reported MIME type, and total byte size. This detects some extension/signature mismatches, but it does not prove that the entire object is a valid image/video, that it can be decoded safely, or that it contains no malicious/polyglot payload.

**Required before broad public launch:**
1. Stream the full object through a bounded server-side validation worker; enforce actual byte count while streaming rather than trusting request metadata.
2. Decode images with a maintained image library in an isolated worker; enforce dimensions, pixel count, frame count, and decompression/resource ceilings. Re-encode accepted images to a canonical safe format and strip EXIF/GPS metadata.
3. Probe videos with a maintained media parser in an isolated worker; enforce duration, codec, dimensions, frame rate, and resource ceilings. Transcode to controlled delivery renditions where practical.
4. Add malware scanning or a documented risk-based quarantine decision. Until a scanner is integrated, use an explicit `pending_scan`/quarantine state and do not imply that scanning occurs.
5. Serve only validated derivatives to public users. Keep originals private and inaccessible to public delivery.

### High — deployment and database state are not verified

The SQL migrations are staged in `supabase/drafts/`, not the conventional `supabase/migrations/` directory. They are labeled draft-only and the repository configuration alone cannot establish live project state.

**Required before enabling upload in production:**
1. Compare the connected project's schema, grants, RLS policies, Storage bucket settings, and deployed Edge Function versions against the reviewed draft set.
2. Convert reviewed SQL drafts into ordered migrations only after a schema diff and isolated test run.
3. Apply changes to a disposable/staging Supabase project first; never apply this review directly to production.
4. Verify `ad-media` and `listing-media` are private, have the exact 50 MiB file limit and exact MIME allowlist, and have no unintended public policies.
5. Confirm all required secrets exist only in server-side function configuration. Never put service-role/secret keys in browser code.

### Medium — supported formats are intentionally narrower than the browser preflight

The browser preflight recognizes additional formats such as TIFF, DNG, HEIC/HEIF, AVIF, MOV, M4V, and 3GP. The current server reservation/finalization allowlists support only JPEG, PNG, WebP, MP4, and WebM. The browser check is therefore not a promise that every locally previewable format can be uploaded. Client-side still-image preparation re-encodes supported browser-decodable inputs to JPEG/PNG/WebP derivatives, caps the decoded bitmap at 16 million pixels, and releases the bitmap/canvas after encoding. This is a user-experience and resource guard only: it does not prevent the browser decoder from encountering hostile inputs, and it does not replace isolated server-side full-object decoding or validation.

**Required:** Keep the UI's accepted-upload list aligned with the server allowlist. Add formats only after server-side decode/probe, transformation, delivery, and test coverage exist. In particular, do not accept HEIC/AVIF/MOV merely because the browser can recognize their signatures.

### Medium — public media delivery is intentionally unauthenticated

The legacy `get-ad-media-urls` function has JWT verification disabled in config and does not authenticate a user. Its handler limits delivery to active ads and media rows in the ready state, then returns short-lived signed URLs. The newer listing delivery function similarly provides public delivery only after visibility/category checks.

This is an intentional public-marketplace read path, not an upload authorization path. It depends on private buckets, correct metadata, and the delivery checks remaining fail-closed. Keep the distinction explicit in reviews and tests.

### Medium — operational abuse and observability need staging validation

Database quota functions exist for reservation/finalization/deletion flows, but this review did not verify deployed quotas, provider-level request limits, alerting, cleanup schedules, or cost behavior under adversarial load.

**Required:** Test concurrent reservations, repeated finalization, oversized uploads, abandoned reservations, repeated delete retries, cleanup worker interruption, and signed URL expiry. Add alerts for storage growth, repeated validation failures, cleanup backlog, and quota abuse.

## Required release gates

- [ ] Staging schema and RLS diff reviewed against every SQL draft.
- [ ] Private bucket configuration and policies verified from the live Storage API.
- [ ] Edge Function deployment versions and environment secrets verified.
- [ ] Full-object validation, safe image decode/re-encode, and video probe/transcode strategy implemented.
- [ ] Quarantine/moderation state prevents unvalidated originals from public delivery.
- [ ] Cross-user authorization tests prove user A cannot reserve, read, finalize, or delete user B's media.
- [ ] Concurrent upload and cleanup retry tests pass in staging.
- [ ] Format allowlist is identical across UI, reservation API, bucket configuration, and server validation.
- [ ] Signed URL expiry, cache behavior, and publication pause/delete races are tested.
- [ ] Production rollout has a rollback plan and storage-cost monitoring.

## Explicit non-claims

At this review point, we have **not** verified live Supabase schema/policies/bucket state, deployed function versions, a malware scanner, full-file decoding, image re-encoding, video transcoding, or production upload success. The prior client-side 64-byte signature check remains only a preflight convenience and is not a security boundary.
