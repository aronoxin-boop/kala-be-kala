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
