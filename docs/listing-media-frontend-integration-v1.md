# Listing media frontend integration contract v1

Date: 2026-12-26
Branch: `architecture/blueprint-v1`
Status: implementation contract and source review; no live deployment or Supabase mutation.

## Current frontend state (verified at branch head a8a1c880)

The currently served `index.html` form remains preview-only:
- It validates and serializes listing fields.
- It prepares media in the browser and maintains a local in-memory queue.
- It may persist a local-only draft in IndexedDB.
- On submit it renders a local preview and explicitly states that data has not been saved or published.
- It does not instantiate the authenticated listing workflow or upload media to the server.

## Existing client-side workflow modules (implemented, not connected to the served form)

The repository now contains the following tested building blocks:
- `src/services/listing-drafts.js`: creates an unpublished UUID listing draft through one atomic RPC; verifies a permanent authenticated user; rejects media in the draft payload.
- `src/services/listing-media.js`: reservation → private Storage upload → server finalization, owner-scoped draft progress, signed delivery URL requests, and authenticated deletion.
- `src/app/listing-submission-controller.js`: creates one draft, uploads media only after receiving its server-generated UUID, supports partial-failure retry and draft progress recovery.
- `src/app/listing-form-submission.js`: serializes the form and forwards it to the submission controller.
- `src/app/listing-form-workflow.js`: dependency-injected composition root for Auth, draft creation, media service, controller, and accessible UI state handling.
- `src/app/listing-workflow-view.js` and `src/app/listing-workflow-state-handler.js`: safe fixed-message presentation, accessible busy/error states, and retry UI.
- Unit and mocked integration tests cover the service/controller composition, validation, permanent-auth requirement, draft RPC payload, media retry, and workflow UI.

These tests use mocked Supabase clients. They do not prove that the real Supabase project has the required schema, RPC, RLS policies, private bucket, secrets, or deployed Edge Function versions.

## Supported server contract

The reviewed listing-media flow expects:
- Private Storage bucket: `listing-media`.
- Edge Functions: `reserve-listing-media-upload`, `finalize-listing-media`, `get-listing-media-urls`, and `delete-listing-media`.
- A draft parent row in `listings`, owned by the authenticated user.
- Media metadata rows in `listing_media`, with server-controlled status and sort order.

Canonical server upload types are JPEG, PNG, WebP, MP4, and WebM. Maximum 50 MiB per file and 8 media entries per listing. The browser's broader source-format recognition is not an upload promise: HEIC/HEIF, AVIF, TIFF, DNG, MOV, M4V, and 3GP must be normalized to an accepted format or rejected before upload. Do not rename an unsupported video container to MP4.

## Required sequence when staging is authorized

1. Authenticate and verify a permanent user with `auth.getUser()`.
2. Create an unpublished draft using the atomic RPC; never accept owner identity from the browser.
3. Reserve each media item using the server-generated listing UUID.
4. Upload to the private bucket using the exact server-returned path and `upsert: false`.
5. Finalize each item; a Storage upload without successful finalization is not ready media.
6. Reconcile per-file state and allow safe retry without creating a duplicate draft.
7. Keep the listing unpublished until a separate server-authorized publication/moderation action atomically verifies ownership, draft state, and media readiness.
8. Deliver public media only through the approved delivery function and short-lived signed URLs.

## Release blockers

1. Re-check the target Supabase project's actual Auth provider, allowed origins, schema/RPC definitions, RLS, private bucket, MIME/size limits, and deployed Edge Function versions. Existing audit notes are historical and must not be treated as live verification.
2. Run the migrations and end-to-end checks in an isolated staging Supabase project. Draft SQL in this repository is not proof of installation.
3. Complete the media quarantine/sanitization policy. The current finalizer's signature preflight does not constitute full decode, malware scanning, or video transcoding.
4. Add browser-level tests for sign-in/out during upload, refresh/recovery, cancellation, duplicate submit, partial upload failure, cross-account isolation, signed URL access, and publication races.
5. Connect the served HTML form only after staging acceptance. Preserve the current local preview and never claim that a draft is published.
6. Request explicit approval before applying migrations, configuring buckets/secrets, deploying Edge Functions, or enabling writes against the production project.

## Explicit non-claims

No live listing was created, no media was uploaded to Supabase, no live Storage bucket or deployed Edge Function was verified, no listing was published, and no browser/device end-to-end test was run as part of this source review. The currently served HTML form remains preview-only.
