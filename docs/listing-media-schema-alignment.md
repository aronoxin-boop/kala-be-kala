# Listing and media identity alignment

Status: architecture decision and implementation blocker. Draft only; no database or production changes.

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
