# Beta OTP abuse controls — Kala be Kala

Review date: 2026-12-27  
Target: isolated Supabase beta project `yugxzcfimqkoneqdxvil`  
Status: **DESIGN ONLY — NOT CONFIGURED OR ENABLED**

## Security boundary and architecture

Supabase Auth remains the authority for OTP generation, expiry, verification, and session issuance. The browser's resend cooldown and CAPTCHA-token presence check are usability/integration guards only; they are not enforcement boundaries.

Use layered controls:
1. Supabase Auth project-wide SMS send limit.
2. Supabase Auth per-IP limits on OTP/signup/resend and verification endpoints.
3. Supabase Auth per-phone minimum SMS frequency.
4. Supabase Auth CAPTCHA verification (Turnstile or hCaptcha) on phone sign-in/sign-up.
5. SMS provider account-level daily/monthly quota, spend controls where available, approved authentication template, and operator/route controls.
6. Generic client error handling; never surface provider response bodies or raw Auth diagnostics.

## Verified Supabase behavior

The current Supabase Auth rate-limit documentation (updated 2026-12-22) documents:
- Project-wide SMS sends: default 30 messages per hour, configurable as `rate_limit_sms_sent`.
- Per-IP OTP/signup/resend and related endpoints: default 30 requests per 5 minutes, configurable as `rate_limit_otp`. Each endpoint has its own IP bucket.
- Per-IP token verification endpoint `/auth/v1/verify`: default 30 requests per 5 minutes, configurable as `rate_limit_verify`.
- Per-phone SMS OTP frequency: 60-second minimum interval, configurable as `sms_max_frequency`.
- IP-based limits use token buckets; sustained over-limit requests receive HTTP 429.
- Supabase CAPTCHA supports Cloudflare Turnstile and hCaptcha.

The Send SMS Hook event contract documents `user` and `sms` (including the OTP). It does not document a trusted end-user IP field. Therefore, do not implement a purported per-IP security limit in the Edge Function by reading arbitrary forwarded headers from this hook. Enforce IP limits at Supabase Auth, where the original Auth request is rate-limited.

## Proposed initial beta settings (owner review required)

These are conservative staging targets to review, not live settings and not a production recommendation:
- Project-wide SMS send ceiling: start at **10 SMS/hour** for the invite-only test phase; increase only after observed legitimate demand and provider cost review.
- OTP/signup/resend per-IP: start at **10 requests per 5 minutes** if the Dashboard supports the intended effective limit and burst behavior; verify with controlled tests.
- Verification per-IP: start at **10 requests per 5 minutes** if compatible with test workflow; verify the effective bucket and legitimate retry behavior.
- Per-phone SMS frequency: keep at least **60 seconds**. Do not reduce it for convenience.
- CAPTCHA: enable Supabase Auth CAPTCHA with one selected provider (Turnstile or hCaptcha); verify the secret only in Supabase Auth settings and provide the matching sitekey/widget token in the frontend.
- Provider controls: require a provider-side daily/monthly ceiling or a documented way to suspend sending; use an approved OTP template; do not activate automatic failover for ambiguous timeouts.

Before applying any value, inspect the current beta project's plan and available Dashboard controls. Record actual before/after values and a rollback path. Do not assume values from this document have been applied.

## Hook-specific findings

The existing `send-sms` Edge Function is a signed delivery adapter, not an Auth rate limiter:
- It verifies the Standard Webhooks signature before parsing the event.
- It bounds the body, validates Iranian E.164 destinations and OTP shape, and returns generic errors.
- It has no provider adapter and returns 503 for valid events until one is explicitly approved.
- The documented hook payload does not provide a trusted client IP; per-IP limiting belongs to Supabase Auth.
- The hook must not log OTPs, full phone numbers, secrets, or complete payloads.
- A valid signed webhook may be retried/replayed within the signature time window. Durable deduplication requires a shared persistent store or provider idempotency contract; a process-local Map is not an adequate control. This must be resolved and tested before enabling the hosted hook/provider.

## Acceptance tests required in isolated beta

Run only after explicit owner approval, with test accounts and owner-controlled SIMs:
1. CAPTCHA missing, malformed, expired, and valid token cases; invalid proof must be rejected by Supabase Auth.
2. Send OTP repeatedly from one test IP until the configured per-IP limit is reached; confirm 429 and generic UI state.
3. Send OTP to one test number repeatedly; confirm the per-phone interval is enforced even across browser reloads/devices.
4. Exercise project-wide SMS cap across multiple test numbers; confirm the aggregate ceiling blocks further delivery.
5. Exercise verification attempts until the configured verification limit is reached; confirm no session is created on failure.
6. Confirm provider-side daily quota/stop control prevents unbounded spend.
7. Test hook invalid signature, stale signature, oversized payload, invalid phone, missing provider, provider timeout and duplicate webhook delivery.
8. Verify logs and client-visible errors contain no OTP, full phone, provider credentials, raw provider body, or internal exception.
9. Record effective configured values, test timestamps, outcomes, and rollback steps.

## Current implementation state

- OTP UI requires a CAPTCHA token by default, but the served page remains `isConfigured: false`; no CAPTCHA widget/sitekey is present.
- The controller maps documented Auth rate-limit responses to a generic `rate-limited` state. This is presentation only.
- Send SMS Hook scaffold is local to the development branch; no provider adapter or hosted deployment exists.
- No Auth rate limits, CAPTCHA settings, secrets, SMS provider credentials, hosted hooks, or Edge Functions have been changed.
- No real SMS was sent.
- External tester invitation remains **NO-GO** until all beta exit criteria pass.

## References

- Supabase Auth rate limits: https://supabase.com/docs/guides/auth/rate-limits
- Supabase CAPTCHA: https://supabase.com/docs/guides/auth/auth-captcha
- Supabase Send SMS Hook: https://supabase.com/docs/guides/auth/auth-hooks/send-sms-hook
- Supabase Auth Hooks security model: https://supabase.com/docs/guides/auth/auth-hooks


## Durable duplicate-webhook handling — implementation contract (2026-12-27)

The development handler now requires a shared idempotency-store adapter:
1. Atomically claim the signed `webhook-id` before contacting the provider. A unique event key and first-writer-wins claim are mandatory.
2. Dispatch only when the claim returns `claimed`. Existing `sent` events are acknowledged; `processing` and `uncertain` states never dispatch again.
3. On provider timeout/rejection, record `uncertain` where possible. Do not clear the claim or automatically resend: provider acceptance may have occurred despite the timeout.
4. If provider success is returned but persisting `sent` fails, retain the non-dispatchable processing state and require reconciliation.
5. If the store is absent or unavailable, fail closed before sending.

The tests currently inject an in-memory Map solely as a deterministic test double. This does not satisfy the durable-store gate. A production adapter still needs a reviewed Postgres atomic claim/state design, unique event identity, service-only access, retention, and a manual reconciliation path for ambiguous events. No SQL or live Supabase project change is authorized or has been performed.
