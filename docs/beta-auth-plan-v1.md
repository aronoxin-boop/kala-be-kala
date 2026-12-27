# Beta authentication plan — Kala be Kala

Status date: 2026-12-27
Target branch: `architecture/blueprint-v1`
Target Supabase project: `kala-be-kala-beta` (`yugxzcfimqkoneqdxvil`)
Production project: `kala-be-kala` (`bgybtuydfloufaxmquwr`)

## Decision boundary

This document is a design and verification plan only. It does not enable providers, change Auth settings, enter credentials, send OTP messages, create users, change redirect allowlists, or apply SQL. The beta project remains isolated and empty until the owner explicitly approves configuration and deployment.

## User-facing sign-in requirement

The intended primary identity for the Iranian marketplace is an Iranian mobile number in E.164 format:
- Accept common local input such as `09123456789`.
- Normalize to `+989123456789` before sending to Auth.
- Reject invalid Iranian mobile prefixes/lengths and do not silently reinterpret foreign numbers.
- Never store or log OTP values.
- Keep the phone number private; public profile display name must not expose it.

## Provider choice and gating

Preferred direction: Supabase Phone OTP, only after an SMS delivery path that reliably supports Iranian +98 numbers has been independently verified.

Before enabling Phone Auth:
1. Identify a provider or Supabase Send SMS Hook integration that explicitly supports delivery to Iranian mobile networks.
2. Verify sender-ID/template requirements, delivery reports, retry behavior, rate limits, fraud controls, data handling, and current per-message cost.
3. Test delivery and abuse controls with a small, owner-approved staging-only test.
4. Confirm whether Supabase's configured SMS provider or a Send SMS Hook is the correct integration for that provider.
5. Record credentials only in the provider/Supabase secret manager, never in source control or browser code.

Do not assume Twilio or any other provider supports +98 delivery. Do not enable Phone Auth or incur SMS charges until the delivery path and costs are verified and the owner explicitly approves.

Email Auth is currently known to be enabled on the production project, but the beta project's provider settings have not been verified. Do not infer beta settings from production. Email may be used for internal engineering access only if explicitly configured and approved; it does not replace the required Iranian mobile sign-in experience without an owner decision.

Google OAuth is not the selected primary sign-in method for this product. Existing browser code currently exposes only Google sign-in and keeps it disabled. Do not enable Google merely to make the button work. Refactor the UI/service around the approved phone OTP flow after the SMS path is verified.

## Required Auth flow

1. User enters a mobile number.
2. Client normalizes and validates it to E.164 (+98).
3. Server/Auth rate limits OTP requests by IP/device/phone and applies abuse controls.
4. Supabase sends OTP through the verified provider/hook.
5. User enters OTP; client verifies it with Supabase Auth.
6. App obtains the user from `auth.getUser()`; never trust a caller-supplied user ID.
7. Profile bootstrap creates a minimal profile keyed to `auth.users.id`, with display name separate from phone.
8. Session persists using PKCE-compatible Supabase client settings; sign-out clears the local session.
9. Account switching is tested to ensure IndexedDB drafts and private data do not leak across users.

## Security and privacy requirements

- OTP and access/refresh tokens must never appear in application logs, analytics, URLs, or error messages.
- Use exact Site URL and redirect allowlist entries for the staging origin only; no wildcard origins.
- Use CAPTCHA or equivalent abuse controls before inviting external testers.
- Apply per-phone, per-IP and per-device request/verification limits; protect resend and guessing paths.
- Keep public profile fields separate from private contact data.
- Enforce profile ownership through RLS; user IDs derive from the verified JWT.
- Verify anon, user A, user B and user C access boundaries with real staging JWTs.
- Account deletion and phone-number change/recovery need explicit flows before public launch.
- Never place service-role keys or SMS provider secrets in frontend assets.

## Implementation sequence

1. Confirm the staging origin/domain and exact callback path.
2. Verify the SMS provider's +98 support, pricing and operational requirements; document evidence.
3. Obtain explicit owner approval for the selected provider and any expected charges.
4. Configure Auth only in the isolated beta project; set exact Site URL/redirect allowlist and abuse controls.
5. Implement phone input normalization, OTP request, verification, resend cooldown, expiry, attempt limits and accessible error states.
6. Connect verified sessions to profile bootstrap; add RLS and account-isolation tests.
7. Test real delivery and sign-in on mobile and desktop with multiple staging test accounts.
8. Record rollback steps and only then close the Auth beta gate.

## Current verified state (2026-12-27)

- Separate beta project exists and is `ACTIVE_HEALTHY`.
- Beta project currently has no migrations and no Edge Functions.
- Beta project Auth provider settings were not available through the read-only project inspection tools; their status is unknown.
- The development branch's served page is now pinned to the beta project URL and publishable key and checks that the URL hostname matches the expected beta project ref.
- Existing app code supports PKCE callback/session handling, but the current auth entry adapter is Google-only, has no redirect URL, and remains intentionally disabled.
- Production project and its Auth settings have not been changed.

## Go / no-go

Auth remains **NO-GO** until +98 OTP delivery and cost are verified, provider configuration is approved, staging-only URLs and controls are configured, and real multi-account tests pass. No provider settings or credentials are changed by this plan.

## Phone OTP code scaffold (2026-12-27)

Implemented on the development branch only:
- `src/services/iranian-phone.js`: strict normalization of Iranian mobile numbers to E.164; accepts local 09, +989, 989 and 00989 forms, including Persian and Arabic numerals. Foreign numbers, landlines, malformed lengths and ambiguous input are rejected. Six-digit OTP input can also be normalized from Persian/Arabic numerals.
- `src/services/auth.js`: adds Supabase `signInWithOtp` and `verifyOtp` adapters. The verification path immediately calls `auth.getUser()` and requires a verified user ID before returning success. Existing Google adapter remains but is not the selected primary sign-in method.
- `src/app/phone-otp-controller.js`: manages phone entry, code request, verification, generic errors, duplicate-call prevention and a resend cooldown. The controller's `isConfigured` gate defaults to false. The cooldown is UX-only and is not a security control; server/provider rate limits and abuse controls remain mandatory.
- Tests: `tests/iranian-phone.test.mjs`, `tests/auth-phone-otp.test.mjs`, and `tests/phone-otp-controller.test.mjs`; existing `tests/auth-service.test.mjs` fake SDK client was updated with OTP methods.

Verification:
- 25 focused Node tests passed locally against temporary local mirrors of the phone-auth implementation, its focused tests, and the updated existing Auth service tests.
- The full repository test suite has not yet been confirmed by GitHub Actions; current Actions jobs are queued without a runner.
- No UI is connected to the phone OTP controller yet. No phone OTP request has been sent.

No-go boundary remains unchanged:
- `isConfigured` is false by default; no real OTP request is enabled in the UI.
- No provider has been selected or credentialed.
- No hosted Phone Auth setting, Auth hook, secret, Edge Function deployment, redirect allowlist, SQL or RLS policy has been changed.
- No SMS was sent and no SMS cost incurred.
