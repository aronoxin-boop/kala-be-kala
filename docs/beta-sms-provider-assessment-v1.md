# Iranian OTP SMS provider assessment — Beta

Assessment date: 2026-12-27
Target: isolated Supabase beta project `yugxzcfimqkoneqdxvil`
Decision: **No provider selected; no credentials or paid service configured.**

## Architecture decision

Use Supabase Auth Phone OTP as the identity and verification authority, with Supabase Auth's Send SMS Hook as the provider adapter boundary. The hook can call an HTTP endpoint such as a beta-only Edge Function. Supabase documents Send SMS Hooks as available on Free and Pro plans and specifically supports regional SMS providers. HTTP hook requests are signed using Standard Webhooks headers; verify the signature before processing. Never trust an unsigned request.

The application must never generate, store, verify, or log OTP codes itself. Supabase Auth owns OTP issuance, expiry, attempt verification, and session creation. The hook only delivers the OTP included in the authenticated hook event.

## Provider evidence

### Candidate A — Faraz SMS (first technical PoC candidate; not yet approved)

Evidence found:
- Faraz's API base URL is documented as `https://api.iranpayamak.com`.
- Its REST API exposes a pattern-send endpoint `POST /ws/v1/sms/pattern`, API-key authentication, recipient, pattern code and attributes.
- Its published SDK documentation describes pattern/OTP sending and advises calling the provider from a backend rather than shipping API keys to browsers.
- A provider-authored support response points to its own REST API and documentation.

Open items that block selection:
- Written confirmation that OTP pattern messages can be sent to all relevant Iranian mobile operators and numbers, including +98-formatted E.164 recipients or an agreed normalization to domestic 09 format.
- Confirm service-line/whitelist requirements, pattern approval and delivery SLA for authentication messages.
- Current 1405/2026 per-message pricing, minimum top-up, expiry/refund rules, taxes and sender-line charges.
- Confirm delivery receipts, duplicate/idempotency behavior, timeout semantics and support response times.
- Obtain a staging/test account and run a real end-to-end OTP test only after owner approval.

### Candidate B — Kavenegar (secondary candidate)

Evidence found:
- A maintained npm package describes Kavenegar as an SMS and voice web service and links to its web-service documentation.
- This is enough to keep it on the shortlist, but not enough to assert current OTP-pattern suitability, +98 formatting requirements, pricing or delivery performance.

Open items: official current API documentation, template/pattern OTP support, +98 normalization, service-line requirements, pricing, delivery receipts and test-account access.

### Candidate C — Melipayamak (secondary candidate)

Evidence found:
- Its public Node.js sample repository describes its SMS web service and registration/test-message offering.
- The available source does not establish current +98 OTP-template compatibility, delivery performance, pricing or the exact API contract needed by a Supabase hook.

Open items: official current API documentation, OTP/pattern method, +98 normalization, service-line requirements, pricing, delivery receipts and test-account access.

## Pricing note

A Faraz SMS channel post surfaced historical rates dated 1404/02/01. Those rates are stale and must not be used as a 1405/2026 quote. No current price has been verified for any candidate. Do not purchase credit or enable paid delivery based on old public rates.

## Required provider acceptance test

Run only in beta and only after explicit owner approval:
1. Test one owner-controlled Iranian mobile number on each major operator represented by the test group.
2. Test domestic `09xxxxxxxxx` input and E.164 `+989xxxxxxxxx` input; normalize at the adapter boundary according to the provider's documented contract.
3. Verify the OTP arrives promptly, is readable in Persian, and is not blocked by promotional-message filtering.
4. Verify Supabase accepts the OTP and creates a valid session; the provider response alone is not proof of authentication.
5. Exercise invalid number, provider timeout, provider rejection, duplicate webhook, resend cooldown and rate-limit paths.
6. Confirm no OTP, API key, phone number or full provider response is written to logs.
7. Record real delivery times, failures and exact cost per successful verification.

## Hook implementation requirements

- Use a dedicated beta Edge Function, not a browser call.
- Verify Supabase Standard Webhooks signature and timestamp; reject stale or invalid signatures.
- Store provider API key and hook secret only as beta project secrets.
- Enforce strict destination validation and normalize number format without accepting arbitrary destinations.
- Use only a pre-approved OTP template; do not allow arbitrary message text from the client.
- Avoid automatic provider failover on ambiguous timeouts because the first provider may already have accepted the SMS, causing duplicate OTP messages.
- Apply request timeout, bounded retries only for safe failures, and provider-level idempotency where supported.
- Logs contain correlation ID, provider status category and timing only; never OTP, API key, full phone or full hook payload.
- Keep the adapter provider-neutral so the provider can be changed without changing Auth UI or database identity.

## Current status and next gate

- Supabase beta project exists and is isolated from production.
- Supabase Send SMS Hook is documented as available on Free and Pro.
- No provider has been selected or tested against real Iranian networks.
- No provider credentials have been requested or stored.
- No Auth settings, database migrations, Edge Functions, or live project configuration have been changed.

**NO-GO** for enabling Phone Auth until one provider passes the acceptance test, current pricing is confirmed, and the owner explicitly approves the provider and expected spend.


## Signed hook scaffold implementation (2026-12-27)

Implemented on the development branch only:
- `supabase/functions/_shared/send-sms-hook.mjs`: provider-neutral request handling, 20 KiB bounded streaming body read, fatal UTF-8 decoding, strict Iranian E.164 destination validation, OTP shape validation, no payload logging, and generic provider failure responses. Signature verification is injected rather than reimplemented here.
- `supabase/functions/send-sms/index.ts`: Supabase Edge Function entry point using the maintained `standardwebhooks@1.0.0` library for Standard Webhooks verification. It supports the documented `v1,whsec_...` secret format and pipe-separated rotation secrets. It reads only `SEND_SMS_HOOK_SECRET`; no SMS provider adapter is configured, so valid requests fail closed with HTTP 503.
- `supabase/config.toml`: `[functions.send-sms]` sets `verify_jwt = false` because Auth invokes the hook before a user session exists. The handler itself verifies the Standard Webhooks signature. This function-level setting does not enable the Auth hook.
- `tests/send-sms-hook.test.mjs`: Node tests for unsigned/stale/malformed requests, no-provider fail-closed behavior, valid test-verifier delivery, invalid phone formats, and generic provider errors.
- `supabase/functions/_shared/send-sms-hook.standardwebhooks.test.ts`: Deno tests against the actual Standard Webhooks library for valid signatures and tampered payload rejection.
- `.github/workflows/media-validation.yml`: includes the SMS function in Deno type-checking and adds the Standard Webhooks test command.

Verification performed:
- The four Node unit tests passed locally on Node 22.16.0 using a temporary local copy of the exact handler and test source.
- Deno is not installed in the current execution environment, so the Deno library integration tests and Edge Function type-check have not been run locally.
- GitHub Actions runs remain queued with no runner assigned; CI has not yet verified these changes.

Important boundary:
- No Edge Function has been deployed.
- No hosted Auth hook has been configured or enabled. The function-level `verify_jwt = false` entry is not an Auth hook activation.
- No secrets or provider credentials have been created.
- No SMS was sent and no paid provider was activated.
- Do not treat the scaffold as production-ready until the Deno tests and CI complete and the provider integration is reviewed.

## Official API re-check and revised shortlist (2026-12-27)

This review updates the earlier candidate ordering. It does not select or activate a provider.

### 1) Kavenegar — strongest technical fit for first controlled PoC

Official documentation confirms:
- `verify/lookup` is designed for verification/OTP messages, uses a pre-approved template, and accepts a string `token` (therefore leading-zero OTP values can be preserved).
- The recipient parameter accepts domestic `09...`, `0098...` and `+98...` formats. The documentation says the verification service supports 148 countries and chooses a suitable sender prefix.
- The OTP endpoint does not require the application to pass a sender number.
- OTP/verification service is only enabled on Advanced and Super Advanced plans. The currently published annual plan fees are 600,000 toman and 1,200,000 toman respectively; a one-week advanced trial and 50,000 rial credit are advertised. These are service-plan fees, not the per-message price.
- The public status page currently reports the API as operational; this is a point-in-time status, not an SLA.

Technical implication: Kavenegar is now the leading candidate for a Supabase Send SMS Hook adapter because the Auth-generated OTP can be passed as a string token to its OTP lookup endpoint without changing the Auth verification authority.

Still required before selection:
- Written confirmation of current per-OTP charge, applicable operator routes, any template approval and account prerequisites.
- Confirm the exact account plan needed for the beta and whether its test allowance includes OTP/verification calls.
- Confirm delivery receipts, timeouts, IP restrictions and support for the exact Supabase hook request pattern.
- Run a controlled test on owner-controlled SIMs across MCI, Irancell and Rightel only after explicit approval.

### 2) Melipayamak — viable secondary candidate, with OTP-format caveat

Official documentation currently exposes a dedicated `SendOtp` method. The page was last updated 17 Mordad 1405 and describes:
- A fixed message body with a numeric `code` parameter typed as integer.
- A single recipient per request.
- API/IP restrictions, daily/volume limits, sender restrictions and a black-list response.
- A separate REST endpoint is shown; the sample PHP code disables TLS certificate verification and must not be copied as-is.

Important caveat: because the OTP is typed as an integer, leading zeroes may be lost. That needs explicit vendor confirmation or a different approved pattern method before it can safely carry Supabase-generated OTPs. The fixed template text is also less flexible than a string-token verification template.

### 3) Faraz SMS — keep on shortlist, but not first for this hook

Earlier research found pattern-send capabilities and examples, but this re-check did not find equally clear, current official evidence for passing a Supabase-generated OTP as a string token through an approved authentication template. Do not select it until the provider confirms this exact flow and +98 delivery in writing.

### Cost conclusion

Kavenegar's published annual Advanced plan fee is now visible, but its per-OTP cost was not verified from the accessible pricing page. Melipayamak's current SendOtp per-message price was also not established. Do not estimate total verification cost from ordinary promotional SMS tariffs: OTP plans, service-line routes, operator, and retry behavior can change the unit economics.

### Revised recommendation

Kavenegar is the first provider to request a written quote and technical confirmation from; Melipayamak is the backup pending the leading-zero issue. This is a technical shortlist only—not authorization to create an account, buy a plan, load credit, add secrets, or send a live SMS.

Sources reviewed:
- Kavenegar REST API and Lookup verification: https://kavenegar.com/rest.html
- Kavenegar plan/pricing page: https://kavenegar.com/pricing.html
- Kavenegar public status: https://status.kavenegar.com/
- Melipayamak official SendOtp API page: https://www.melipayamak.com/api/sendotp/

## Signed event ID propagation — 2026-12-27

- The signed hook handler now validates the Standard Webhooks `webhook-id` header after signature verification and forwards it to the injected provider adapter as `eventId` alongside the destination and OTP.
- This gives a future adapter a stable idempotency input, but it does **not** itself deduplicate webhook retries. A durable shared deduplication claim or a provider-supported idempotency contract is still required before enabling the hosted hook.
- Added focused Node tests for malformed event IDs and event ID propagation. The tests are committed but have not yet been executed locally; CI runner allocation remains unresolved.
- No provider adapter, database deduplication store, hosted hook, secret, or live project setting was added.

## Durable webhook idempotency contract — 2026-12-27

Development-branch code now requires an injected idempotency store before dispatching any OTP:
- `claim(eventId)` must be an atomic, shared, durable first-writer-wins operation. Only the request receiving `{ status: "claimed" }` may call the SMS provider.
- A previously completed event returns `sent` and is acknowledged without another provider call.
- A concurrent event in `processing` receives a retryable generic 503 response but is never allowed to dispatch.
- An ambiguous provider failure is recorded as `uncertain`. It is not automatically retried because the provider may already have accepted the SMS.
- If the provider accepts the SMS but persisting `sent` fails, the processing claim remains non-dispatchable. This requires reconciliation rather than blind resend.
- Storage errors fail closed before provider dispatch. No process-local Map is accepted as production storage.

Important limitation: the current tests use a deterministic in-memory Map as a test double only. **No production durable adapter or database schema has been implemented yet.** The next implementation gate is a reviewed Postgres-backed atomic claim/state store with a unique event key, narrowly scoped server-only access, retention/cleanup, and explicit operator reconciliation for uncertain events. Draft SQL may be authored and tested in disposable PostgreSQL only; no live SQL is authorized.

Added tests cover sequential duplicate delivery, concurrent duplicate claims, provider timeout/ambiguous failure, failure to persist success, missing storage and storage errors. These tests are committed; local and CI execution status must be recorded separately. No provider, database schema, hosted setting, secret, Edge Function deployment or real SMS delivery has been enabled. External tester invitation remains **NO-GO**.
