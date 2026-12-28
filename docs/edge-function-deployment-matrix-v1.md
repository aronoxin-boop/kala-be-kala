# Edge Function deployment matrix — canonical beta v1

Date: 2026-12-28
Reviewed branch: `architecture/blueprint-v1`
Target: isolated beta project `yugxzcfimqkoneqdxvil` only
Status: source/config review; NOT deployed

## Canonical UUID listing-media functions

| Function | Gateway JWT | Additional enforcement | Dependencies |
|---|---:|---|---|
| `reserve-listing-media-upload` | Required | Verifies a permanent Auth user; derives owner and object path server-side | Core listings, atomic draft RPC, reservation RPC/quota, Auth, allowed-origin list, publishable + secret server keys |
| `finalize-listing-media` | Required | Verifies permanent user, ownership/path, actual object signature/size, sanitizes raster images, then finalizes via RPC | Listing media/reservation schema, private `listing-media` bucket, finalization RPC/quota, ImageMagick WASM dependency, Auth and server keys |
| `get-listing-media-urls` | **Disabled intentionally** | Public endpoint; independently requires a publicly visible active listing, allowed category, canonical media paths and ready media; returns short-lived signed URLs only | Listings/categories/listing_media, private bucket, visibility/category policy, server secret, exact allowed origins |
| `delete-listing-media` | Required | Verifies permanent user, consumes quota, claims owner media row, validates path and reconciles Storage before final metadata deletion | Listing media deletion/quota RPCs, private bucket, Storage API and metadata read, Auth and server keys |
| `cleanup-listing-media-orphans` | Disabled intentionally | Rejects browser Origin, requires `MEDIA_CLEANUP_SECRET`, constant-time secret comparison and bounded cleanup batch | Orphan-claim/release/complete RPCs, private bucket, Storage API, server secret; must be invoked by a separately secured scheduler |

The public delivery function is the deliberate exception: it does not require a user session. Its handler applies the public visibility and media policy before minting 120-second signed URLs. The JWT exemption is not permission to read the private bucket directly.

All three owner mutations keep gateway JWT verification enabled and also verify the bearer token in the handler. A verified permanent account is required; anonymous Auth users are rejected.

## Explicitly held / excluded functions

- `send-sms`: JWT verification is disabled because Supabase Auth calls the hook before a user session exists; the Standard Webhooks signature is verified in the handler. However, the current handler intentionally has `sendSms` and `idempotencyStore` unset and therefore is not a working delivery integration. Do not configure the Auth hook or deploy for real traffic until an Iran-capable SMS provider, durable idempotency store, secrets, pricing and owner approval are complete.
- Numeric legacy `ads/ad_media` functions (`get-ad-media-urls`, `reserve-ad-media-upload`, `finalize-ad-media`, `delete-ad-media`, `cleanup-ad-media-orphans`) are not part of the canonical UUID listing rollout. Do not mix their schema, bucket or RPCs into this deployment.
- No function is currently authorized for beta deployment by this review. No cron/scheduler has been configured.

## Required server configuration

Before deploying any canonical function, prepare and verify only in the isolated beta project:

- `SUPABASE_URL`
- publishable key material for the owner-authenticated reservation/finalization handlers (`SUPABASE_PUBLISHABLE_KEYS` or the supported legacy fallback)
- server-only secret key material (`SUPABASE_SECRET_KEYS` or supported legacy fallback); never expose it to browser code
- `ALLOWED_ORIGINS`: exact HTTPS staging origin(s), comma-separated; no wildcard
- `MEDIA_CLEANUP_SECRET`: a high-entropy secret stored only in the function secret manager and scheduler for cleanup invocation

The private bucket must be created with the exact settings in the canonical migration manifest before the Storage policy migration. Do not make the bucket public.

## Deployment and verification order

1. Confirm project ref is exactly `yugxzcfimqkoneqdxvil`; reject production ref `bgybtuydfloufaxmquwr`.
2. Verify a restorable beta backup and apply the reviewed canonical migrations in manifest order.
3. Create and verify private `listing-media` bucket and its MIME/size limits.
4. Configure exact staging origins and server-only secrets.
5. Deploy the three owner functions with JWT verification enabled.
6. Deploy the public signed-delivery function with gateway JWT verification disabled only after its public visibility/category/path checks and private-bucket policy are verified.
7. Deploy cleanup only after its secret is set and a secure scheduler/invocation path is documented; test unauthorized, wrong-secret, browser-origin and bounded-batch cases.
8. Test with real beta accounts: anonymous rejection, owner A/B isolation, public active listing delivery, paused/deleted/expired listing denial, disallowed category denial, signed URL expiry, deletion retry and orphan cleanup.
9. Keep the currently served form preview-only until browser-level acceptance passes. Successful media upload must not publish a listing.

## CI/config consistency

`supabase/config.toml` now explicitly records JWT mode for every canonical listing-media function. Static CI watches both `supabase/config.toml` and `supabase/functions/**`, so a future auth/config change cannot silently skip the static workflow. The focused test asserts public delivery gates, owner mutation JWT settings, and cleanup/SMS compensating controls.

## Current decision

**NO-GO for deployment and tester invitations.** This is a source-level deployment matrix and configuration correction only. It does not configure Auth, create secrets, provision Storage, apply SQL, deploy functions, send SMS, or modify either hosted Supabase project.
