# Frontend foundation — v1

Status: isolated frontend foundation; not yet wired into the live page.

## Decisions
- Keep the existing static page intact while the modular implementation is built and tested separately.
- Use native browser ES modules and Node's built-in test runner first; no framework or paid dependency is introduced at this stage.
- Keep Supabase access behind an injected client and a small service boundary.
- The first data service is read-only and lists active legacy ads. No listing writes are exposed until the new listing schema, authentication, and RLS are deployed and integration-tested.
- Render untrusted listing text with `textContent`; do not interpolate database values into HTML.
- Validate barter-specific fields (one offered asset, 1–5 wants, cash direction/amount) and media limits (8 files, 50 MiB each, MIME allowlist) in a pure module. Server-side validation remains mandatory.

## Files
- `src/features/listings/validation.js`: pure listing and media validation.
- `src/services/ads.js`: read-only active-ad query.
- `src/app/marketplace-controller.js`: DOM controller with dependency injection and safe text rendering.
- `src/app/listing-form-adapter.js`: pure serialization of the existing form into validated domain input.
- `src/app/listing-form-submission.js`: narrow bridge from the DOM form to the tested submission controller; it does not instantiate Supabase or publish ads.
- `src/app/listing-form-workflow.js` and `src/app/listing-submission-controller.js`: dependency-injected orchestration for verified Auth, atomic unpublished draft creation, private media reservation/upload/finalization, and retry without duplicate drafts. This composition remains gated from the live page.
- `src/services/listing-media.js`: UUID-based private media client service; separate from the legacy numeric ad-media model.
- `tests/listing-validation.test.mjs`, `tests/listing-form-adapter.test.mjs`, `tests/listing-form-submission.test.mjs`, `tests/listing-form-workflow.test.mjs`, `tests/listing-submission-integration.test.mjs`, `tests/listing-draft-service.test.mjs`: dependency-free contract and orchestration tests, including private media upload failure/retry.

## Not done yet
- No Auth, listing insert/update, media upload, moderation, or offer/chat writes are enabled.
- No Supabase migration, bucket, policy, function, or production setting was changed.
- The current `index.html` still uses the prototype preview handler. The form-to-controller bridge is implemented and unit-tested but is not yet wired into the page; wiring it must wait for deployed Auth, schema/RLS, private Storage, Edge Functions, and end-to-end acceptance tests.
