# Listing media frontend integration readiness review v1

Date: 2026-12-26
Reviewed commit: `12b0443c730f1aad46da948bdc732988354b59ea`
Branch: `architecture/blueprint-v1`
Scope: repository source review only. No live Supabase project, schema, bucket, Edge Function, or deployment was changed.

## Executive finding

The repository has a tested UUID listing-media service and a tested submission controller, but the currently served HTML form is **not connected to them**. The user-facing form currently performs local media preparation, preview, and optional local draft persistence only. Its submit handler validates the form and builds a local preview; it does not create a database draft, upload files, or publish a listing.

This is a deliberate fail-closed state, consistent with the UI notice that real uploads/publication are not enabled. Do not describe the current website as accepting uploaded media on the server.

## Current frontend path

1. `index.html` sets the file input accept list from `MEDIA_ACCEPT`.
2. Selected files enter the in-memory `mediaQueue`.
3. `prepareMediaSelection` validates signatures for browser File/Blob objects and normalizes still images where browser decoding permits.
4. The page renders local previews and reports unsupported/conversion-required files.
5. Optional local draft save stores prepared media in IndexedDB on the same device. This is not a server upload.
6. On form submit, the handler serializes and validates the data, then renders `#draftPreview`. It does not call a backend workflow.

The visible form hint explicitly says that only local selection/preview is active and real upload is not yet enabled.

## Existing but currently unconnected backend client workflow

- `src/services/listing-media.js` implements reservation → private Storage upload → server finalization, owner-scoped draft progress, signed delivery URL requests, and authenticated deletion.
- `src/services/listing-drafts.js` creates an unpublished UUID listing draft through one atomic RPC. It rejects direct media payloads; the submission controller correctly strips files from the draft RPC payload and uploads them only after the server returns the listing UUID.
- `src/app/listing-submission-controller.js` coordinates one draft plus media upload, partial-failure retry, and refresh recovery (the user must reselect file bytes after refresh).
- `src/app/listing-form-workflow.js` composes the services, but requires an injected media service and state callback. The current `index.html` does not import or instantiate this workflow.
- Unit and integration tests exercise these services/controllers with mocked Supabase clients. Those tests do not establish that the real Supabase project has the required schema, private bucket, RLS policies, functions, secrets, or deployed versions.

## Important compatibility boundary

The browser accepts a wider set of source formats for local preparation than the backend upload contract. The canonical server upload contract is currently JPEG, PNG, WebP, MP4, and WebM. HEIC/HEIF/AVIF/DNG/TIFF images must be normalized by the browser into an accepted derivative before any future upload. MOV/3GP/3G2/M4V are not upload-ready and must not be renamed to MP4; real transcoding would be required.

Do not widen the server allowlist or send unnormalized source files merely because the browser can preview them.

## Blockers before connecting the live form

1. **Environment verification:** confirm the target Supabase project's actual Auth provider, allowed origins, schema/RPC definitions, RLS, private `listing-media` bucket, MIME/size limits, and deployed Edge Function versions. Draft SQL in this repository is not proof of live installation.
2. **Schema alignment:** use only the canonical UUID `listings/listing_media` model. Keep the legacy numeric `ads/ad_media` workflow isolated; do not connect it to the new listing form.
3. **Server validation gate:** the current server finalizer checks metadata, size, and a short header prefix. It does not fully decode/probe, malware-scan, or transcode content. Define and implement the quarantine/validation policy before broad public launch.
4. **UI lifecycle:** wire submit to `createListingFormWorkflow` only after staging verification. Preserve the current local preview and explicit unpublished-draft state. Show distinct states for saving draft, uploading each media item, retryable partial failure, saved unpublished draft, and eventual moderation/publication.
5. **Recovery UX:** connect `recoverDraft` and `uploadRecoveredFiles` only with a deliberate user-facing way to identify and resume the same draft. After refresh, never claim local File bytes were recovered automatically; ask the user to reselect only missing files.
6. **Publication boundary:** successful draft/media upload must remain unpublished. Publication/moderation must be a separate explicit server-authorized action.
7. **Testing:** add browser-level tests for sign-in/out during upload, refresh/recovery, cancellation, duplicate submit, partial upload failure, cross-account draft isolation, inaccessible signed URLs, and publication pause/delete races. Run against an isolated staging Supabase project before any production change.

## Safe next implementation sequence

- Keep the currently served form local-only while the backend deployment state is unknown.
- Build a browser-level integration adapter and UI state renderer behind dependency injection; test it with mocked services without creating network side effects.
- Add a staging-only end-to-end harness once an isolated Supabase environment is available.
- Only after staging gates pass, request explicit approval for live migrations, bucket configuration, secrets, and Edge Function deployment.
- Keep production deployment and the `main` branch untouched until separately approved.

## Explicit non-claims

This review did not upload a file to Supabase, verify a live Storage bucket, verify deployed Edge Function code, publish a listing, test real account isolation against a live project, or run browser/device end-to-end tests. No production integration is claimed.


## UI state adapter added after this review

The branch now also contains:

- `src/app/listing-workflow-view.js`: a DOM-injected presenter that maps internal workflow states to fixed Persian messages, marks active operations with `aria-busy`, exposes retry only for partial media failure, prevents duplicate submission while a saved/partial draft is active, and uses `textContent` rather than HTML insertion.
- `tests/listing-workflow-view.test.mjs`: focused tests for safe messages, busy states, retry visibility, bounded counters, accessible attributes, reset behavior, and omission of raw backend errors.

This adapter is intentionally **not imported by the currently served `index.html`**. It is a tested building block, not a live form integration. The live form remains preview-only until staging deployment checks pass. The workflow controller now emits per-file completion counts after server finalization; the UI must display counts only and must not invent percentage or byte-level progress. The state-handler adapter is now composed by `createListingFormWorkflow` when submit/status DOM nodes are injected; the optional retry button is only accepted with a real callback and invokes the controller retry method. Existing callers may continue supplying an `onState` callback without UI nodes. Neither path is connected to the served HTML form. A workflow-level test now simulates a transient media-upload failure, activates the injected retry control, and asserts that the controller retries the pending media and returns to the saved-unpublished state. This is a mocked integration test, not a live Storage or browser test.
