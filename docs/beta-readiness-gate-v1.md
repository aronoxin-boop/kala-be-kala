# Beta readiness gate — Kala be Kala

Status date: 2026-12-27  
Target branch: `architecture/blueprint-v1`  
Reviewed documentation candidate: `4322f6c5bf9011b2540cb037056fbe888ee31826`; latest code/test commits are recorded in CI below  
Main branch reference (not deployed): `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`  
Production deployment: unchanged; no deployment or live Supabase mutation was performed

## Release decision

**NO-GO for an externally usable beta today.** The current branch is an engineering preview, not a complete marketplace beta. Keep the existing public/main deployment unchanged. Do not merge, deploy, run migrations, enable Auth providers, create buckets, or publish listings as part of this readiness review.

The immediate objective is a small, invite-only staging beta after the blocking gates below pass. Avoid adding optional product features until these gates are closed.

## Verified current state

| Area | Observed state | Beta status |
|---|---|---|
| Homepage and discovery | Persian RTL page, categories, province/city filters, saved-ad UI and marketplace loader exist. | Needs browser/device acceptance |
| Account access | Supabase client is initialized with PKCE, persisted sessions and automatic refresh, but provider/redirect configuration is intentionally disabled, `redirectTo` is not supplied and sign-in button remains disabled. | BLOCKED |
| Staging project | Separate `kala-be-kala-beta` project (`yugxzcfimqkoneqdxvil`, `eu-central-1`, `ACTIVE_HEALTHY`, PostgreSQL 17) is active, but read-only inventory confirms zero public tables, migrations, Edge Functions and Storage buckets. Auth provider configuration is not exposed by the available read-only project tools. | BLOCKED |
| Environment separation | The development page is hard-pinned to the isolated beta project `yugxzcfimqkoneqdxvil` and checks that the URL host matches the project ref; it does not fall back to production. The beta URL/key are still embedded directly rather than injected by a reusable build configuration. | PARTIAL — safe staging pin; production build separation still required |
| Listing form | Validation, category attributes, media selection/preparation, local preview and optional IndexedDB draft are wired. Submit only creates a local preview; it does not persist or publish a listing. | BLOCKED |
| Listing draft backend | Atomic draft RPC and service exist in branch drafts/code, but the served page does not instantiate the submission workflow. | BLOCKED |
| Listing media | Reservation/upload/finalization/delivery/deletion components and tests exist, but the live form is not connected. Live Storage bucket and Edge Function deployment are unverified. | BLOCKED |
| Barter offers | Initial-offer composer and sent/received inbox are wired. Current-version items/cash/acceptances and a sanitized event timeline display; accept/reject/withdraw use server RPC adapters. Counteroffer composer is now wired in source, retaining the other party's current items and the recipient target listing while replacing only the current responder's side. Real staging Auth/RLS/RPC and browser lifecycle remain unverified. | BLOCKED |
| Conversations | Access/service drafts and tests exist; real Auth/RLS/Realtime integration is not verified for the target environment. | BLOCKED |
| Notifications | Private notification table and server-derived offer/message event triggers, recipient-only RPCs, unread count and mark-read actions are drafted; client center uses manual refresh and no message body is copied into notification rows. Real JWT/RLS behavior remains unverified. | BLOCKED |
| Reporting/moderation | Private report schema, server-controlled queue/actions, append-only audit events, reviewer-role checks, standalone review view and listing-card report form/controller exist on the development branch. The form calls the existing report service but cannot submit successfully until real Auth and the draft RPCs are deployed in staging; message-report UI awaits chat. | BLOCKED |
| Security | Many static and disposable-PostgreSQL tests are authored. They do not prove the live Supabase project's grants, RLS, Storage, Auth or Edge Functions. | BLOCKED |
| CI | Static quality + frontend tests passed on `4322f6c` (run 52136720341); PostgreSQL 17 disposable SQL compile/integration passed on `33dcbf7` (run 52136565106); media validation + JavaScript service tests passed on `aadaa17` (run 52136115725). | PASS for isolated CI only; live-project verification still BLOCKED |
| Production isolation | No live Supabase migrations/settings or main-branch deployment were changed during this review. | PRESERVED |

## Hard blockers before inviting testers

1. **Staging environment:** a separate Supabase project `kala-be-kala-beta` is active and healthy, but read-only inspection confirms it is empty: no public tables, migrations, Edge Functions or Storage buckets. Record its project URL, Auth configuration, schema revision, Storage buckets, Edge Function versions, allowed origins and backup/restore procedure. Keep all staging work isolated; do not use production for first integration tests.
2. **Environment split + Auth:** the development page is now hard-pinned to the beta project and rejects a URL/ref mismatch, with no production fallback. Preserve that fail-closed behavior; before a production release, move the URL/key into an explicit build-time environment configuration. Then select and configure one usable sign-in method, exact Site URL and redirect allowlist, and verify callback, session persistence, sign-out and account switching using real test accounts.
3. **Listing persistence:** connect the served form to the atomic draft workflow. A successful submit must create an unpublished draft and show explicit saving/upload/retry states. Do not publish automatically.
4. **Media:** deploy and verify the canonical private listing-media bucket and matching Edge Functions in staging. Test actual image/video uploads, signed delivery, deletion, quotas, refresh recovery and cross-account denial. After refresh, ask users to reselect local files that are no longer available.
5. **Barter core:** complete browser acceptance of counteroffer UI, full Trading Table and timeline; deploy and verify the RPCs in staging. Test two-party acceptance, counteroffer, expiry, cancellation, completion, dispute and deterministic listing locks with two real accounts. Confirm cash-difference direction and IRR units.
6. **Conversation, notifications and safety:** verify participant-only chat, message rate limits, recipient-only notifications, unread/read actions, report submission, contextual scam warnings and safe handling of links/contact details.
7. **Moderation:** establish a controlled first-admin bootstrap, reviewer/admin separation, report queue and an auditable publication action. No client-side status change may publish a listing.
8. **Security:** run RLS/column-grant/Storage tests with real Supabase JWTs for anon, user A, user B and a third user C. Verify draft isolation, private media, contact access, chat access and privileged RPC denial.
9. **Browser acceptance:** execute the documented mobile and desktop flows on real browsers; record PASS/FAIL, device/browser, reproduction steps and evidence.
10. **Operational readiness:** set origin allowlists, rate limiting, error monitoring without sensitive payloads, retention/deletion rules, support contact and a rollback plan.

## Minimum invite-only beta scope

Include only:
- account sign-in and profile completion;
- browse/search/filter active listings;
- create, edit and delete one's own unpublished draft;
- upload and view supported images/videos through private storage and authorized delivery;
- submit, receive, accept/reject and counter a barter offer;
- participant-only conversation, private notifications and contextual safety notices;
- report a listing/user/message;
- controlled moderator review and publication.

Keep cash settlement outside the platform and state clearly that the platform does not receive, hold, escrow or guarantee money or goods.

Defer ratings/reputation, payments, automated dispute adjudication, broad public launch, paid infrastructure and nonessential personalization until the core beta is stable.

## Exit criteria (all required)

- [ ] Auth callback and account isolation pass with real staging accounts.
- [ ] Listing draft persists server-side and remains unpublished until moderator approval.
- [ ] Supported image/video upload, signed delivery, retry and deletion pass in staging.
- [ ] Two-party barter lifecycle and concurrent reservation tests pass.
- [ ] Chat/report/moderation permissions pass with real JWTs and role separation.
- [ ] No unresolved critical/high security issue; no private contact, storage path, token or evidence leaks.
- [ ] Mobile and desktop browser acceptance checklist passes.
- [ ] Latest static, frontend unit and PostgreSQL 17 disposable SQL CI runs finish successfully on the exact candidate commit.
- [ ] A staging backup/restore and rollback drill is recorded.
- [ ] Owner explicitly approves the candidate commit and tester invitation.

## CI and branch notes

- Latest static workflow: [run 52136720341](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52136720341) — success, including frontend unit tests and static Supabase-draft guardrails.
- Latest PostgreSQL 17 disposable SQL workflow: [run 52136565106](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52136565106) — success, including content-reporting, audit immutability, reviewer revocation and forged-metadata tests.
- Latest media validation workflow: [run 52136115725](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52136115725) — success, including JavaScript service tests, media validation/delivery and image sanitization.
- These results prove only isolated CI behavior. They do not prove live Supabase Auth, Data API, RLS, Storage, Realtime or Edge Function behavior.
- Current `main` remains `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`; current development branch is `4322f6c5bf9011b2540cb037056fbe888ee31826`. Do not merge/rebase or deploy as a beta shortcut.
- All SQL under `supabase/drafts/` remains draft-only until separately reviewed, tested in staging and explicitly approved.

## Historical follow-up inspection snapshot — superseded by latest verification

- Current development branch head is `0a1e4f250b494911ad571835bb7d79df22364233`; `main` remains `b612a59ebc4bd84303ced7e6ced7a7cc6e37f641`.
- The beta Supabase project is separate from production and healthy, but has no schema or deployed functions. No migrations, Auth settings, Storage buckets or Edge Functions were changed during this inspection.
- The served app still references production Supabase project `bgybtuydfloufaxmquwr` directly in `index.html`. The beta deployment must not reuse that configuration.
- Auth code is already structured for PKCE and a single callback handler, but provider setup and an exact HTTPS redirect are intentionally absent. The current service only exposes Google sign-in; do not enable it until the owner selects and configures a provider for the target audience.
- No GitHub Actions runs were cancelled or re-run. CI job logs were unavailable, and the long-running `npm test` step remains an unresolved blocker.

## Operating rule for this phase

Work in this order: staging/auth → listing persistence/media → barter/chat → moderation/security → browser acceptance → release candidate. Fix only blockers and regressions needed for these gates. Every completed item must have a reproducible test result; source code or a design document alone is not proof of readiness.


## Phone OTP UI integration progress — 2026-12-27

The Iranian phone OTP path now has a browser-view adapter and a visible entry panel in the served development page:

- `src/app/phone-otp-view.js` renders the controller state, routes phone/code button actions, and detaches listeners on teardown.
- `index.html` mounts the phone-entry panel against the existing Auth service and phone OTP controller.
- `isConfigured` remains explicitly `false`. Phone/code inputs and both actions are disabled; no OTP request can be sent from this UI.
- `tests/phone-otp-view.test.mjs` covers the fail-closed state, code-sent state, input forwarding, listener cleanup and dependency validation.

Four focused view tests passed in a temporary local Node mirror of the new view and test files. This is not a full repository test run and does not establish GitHub Actions success. The latest known Static quality checks run at the time of this update was still queued with no runner assigned; it must be rechecked after the new commits.

This UI wiring does not close the Auth beta blocker: no SMS provider has been selected, no credentials/secrets have been configured, no hosted Auth Hook or Edge Function has been deployed, no real SMS has been sent, and no real staging Auth/browser flow has been verified. External tester invitation remains **NO-GO**.


## OTP verification hardening — 2026-12-27

A review found that the phone OTP controller had a fallback path which could return a positive verification result when the Auth adapter returned no user ID. This conflicted with the Auth service contract, which requires a successful `auth.getUser()` lookup. The controller now fails closed unless a non-empty verified user ID is present; the obsolete `verification-pending` UI state has been removed. A regression test covers a whitespace-only user ID.

Abuse-control boundary remains explicit: the browser's resend cooldown is only a usability guard. Before enabling Phone Auth, configure Supabase Auth rate limits and CAPTCHA/Turnstile or hCaptcha in the isolated beta project, verify the provider's own per-number/IP limits, and test the complete flow. No live project settings were changed. External tester invitation remains **NO-GO**.


## OTP anti-abuse integration contract — 2026-12-27

- The phone OTP Auth adapter accepts an optional CAPTCHA proof and forwards a non-empty token as `options.captchaToken` to Supabase `signInWithOtp`. The UI/controller can pass a proof supplied by a future CAPTCHA adapter; no CAPTCHA vendor or widget is selected or configured in this commit.
- An absent token is intentionally omitted rather than replaced with a fake value. If CAPTCHA is enabled in the hosted Supabase project, the server must reject requests without a valid proof. The browser must not be treated as the enforcement point.
- The in-browser 60-second resend cooldown remains a UX-only guard and is bypassable. It is not a per-IP, per-phone, per-device or project-wide rate limiter.
- Before enabling phone OTP, configure and verify Supabase Auth's project-wide SMS limit, per-IP OTP limit, per-phone SMS frequency, CAPTCHA provider and provider-side anti-abuse controls in the isolated beta project. Test expected 429 and CAPTCHA-failure handling without exposing provider diagnostics to users.

- The OTP view now accepts an injected asynchronous `getCaptchaToken` adapter, passes a non-empty proof to the controller, suppresses duplicate clicks while the challenge is loading, and fails closed with a generic message if token retrieval fails. No CAPTCHA vendor/widget is bundled or activated; the current page remains unconfigured and disabled.
- The OTP controller now requires a non-empty CAPTCHA proof by default before it will call Supabase Auth. This is a client-side fail-closed integration guard only; a user can alter browser code, so Supabase Auth CAPTCHA verification and provider/IP/phone rate limits remain the actual enforcement boundary. Disabling the client requirement must be an explicit, reviewed configuration decision.
- No hosted settings, CAPTCHA secrets, SMS provider credentials, deployments or real SMS sends were changed or performed. External tester invitation remains **NO-GO**.


## Mandatory CAPTCHA gate — 2026-12-27

- `createPhoneOtpController` now defaults `captchaRequired` to `true`. With a configured controller, a missing, blank or whitespace-only proof returns `captcha-required` before invoking the Auth adapter. A non-empty proof is normalized and forwarded.
- Regression tests cover the default-required behavior, empty/missing proof rejection, and successful forwarding when a proof is supplied. The test code has been committed, but it has **not** yet been executed in a local full-repository run.
- The served page still sets `isConfigured: false` and does not instantiate a CAPTCHA vendor widget. This is intentional: no provider or site key has been selected/configured. Even if the UI configuration is changed later, the controller will refuse to request OTP until a proof is supplied.
- The Static quality and Media validation workflows associated with the latest OTP test commit are still queued (runs `52081388725` and `52081388707`); each job has no runner assignment or steps at inspection. No PASS/FAIL result is available.
- This browser guard is not a security boundary by itself. Supabase Auth CAPTCHA verification and provider/project-side rate limits must be enabled and verified in the isolated beta project before any OTP configuration is enabled.
- Current development branch head: `6920ff101f6c9831c80edec40cbb0c1957355f99`. Main remains untouched. External tester invitation remains **NO-GO**.

## OTP rate-limit response handling — 2026-12-27

- The phone OTP controller now recognizes Supabase Auth rate-limit responses using the documented JavaScript Auth error fields (`status` and stable `code`), including HTTP 429, `over_request_rate_limit` and `over_sms_send_rate_limit`.
- Both OTP-send and OTP-verification paths publish a generic `rate-limited` UI state and return a non-sensitive result. Raw provider messages, response bodies and diagnostics are not surfaced.
- Unrelated errors continue through the existing generic failure states. No browser-side retry timer or lockout is presented as server-side enforcement; the existing resend cooldown remains UX-only.
- Focused controller tests were added for 429, stable error codes without status, verification throttling, diagnostic suppression and unrelated errors. These tests are committed but have **not** been executed locally. GitHub Actions status must be checked on the exact candidate commit; queued/no-runner jobs are not test results.
- This is response handling only. It does not configure or enforce project-wide SMS limits, per-IP/per-phone quotas, CAPTCHA verification or SMS-provider controls. Those remain mandatory server-side staging gates. No live Supabase setting, secret, provider account, deployment or SMS send was changed/performed.
- External tester invitation remains **NO-GO**.

## Server-side OTP abuse-control design — 2026-12-27

- Added `docs/beta-otp-abuse-controls-v1.md` with the layered enforcement model, current Supabase Auth limits, proposed conservative staging targets, hook-specific boundaries and a reproducible acceptance-test plan.
- Verified the current Auth limits documentation: project-wide SMS send ceiling defaults to 30/hour; OTP/signup/resend per-IP defaults to 30 requests per 5 minutes; verification per-IP defaults to 30 requests per 5 minutes; per-phone SMS OTP frequency defaults to one request per 60 seconds. CAPTCHA supports Cloudflare Turnstile and hCaptcha.
- Important architecture finding: the documented Send SMS Hook payload contains `user` and `sms` but no trusted client IP. Per-IP enforcement must stay in Supabase Auth; reading arbitrary headers inside the SMS hook would not be a valid substitute.
- The document proposes lower initial invite-only beta ceilings for owner review, but no hosted settings were changed. Provider-level quota/spend controls and durable duplicate-webhook handling remain unresolved acceptance items.
- No provider, CAPTCHA vendor, secrets, hosted hook, Auth settings or Edge Function deployment were configured. No SQL or live Supabase changes were made. External tester invitation remains **NO-GO**.
## Signed SMS webhook event identity — 2026-12-27

- The signed SMS hook handler validates the authenticated Standard Webhooks event ID and passes it to the provider adapter as an idempotency input.
- Regression tests cover malformed IDs and propagation of the verified ID. They are committed but not locally executed; current CI runs have not received a runner.
- This is not durable deduplication. A shared persistent dedupe claim or provider idempotency contract remains a blocker before the hosted hook can be enabled. No database schema, hosted setting or provider was changed.

## SMS webhook idempotency implementation progress — 2026-12-27

- The shared hook handler now fails closed unless an idempotency-store adapter is injected.
- Only an atomic `claim(eventId)` result of `claimed` can dispatch. Existing `sent` events are acknowledged without sending; `processing` and `uncertain` events cannot dispatch again.
- Provider errors are treated as ambiguous: the handler attempts to persist `uncertain` and never releases the claim for an automatic retry. If writing the success state fails after provider acceptance, the event remains blocked in `processing` until reconciliation.
- Added deterministic tests for sequential and concurrent duplicates, provider ambiguity, state-write failure, missing store and store errors. The test Map is an in-memory fake only; it is not evidence of durable persistence.
- **Still BLOCKED:** no production Postgres-backed store, atomic SQL claim function/table, disposable-Postgres integration test, operator reconciliation workflow, or provider idempotency contract exists yet. The hook remains undeployed and has no provider.
- No live SQL, Supabase settings, secrets, Auth hook activation, deployment or SMS send was performed. CI status must be checked on the exact code commit; no unrun test is represented as passing. External tester invitation remains **NO-GO**.


## Full frontend and PostgreSQL CI verification — 2026-12-27

**Verified candidate commit:** `a1819c761f02971616da38979c8014cd9544142c` on `architecture/blueprint-v1`.

- Static quality workflow [52094772677](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52094772677) completed successfully. Its Node test summary is **409 tests, 409 passed, 0 failed**.
- SQL draft compilation workflow [52094772680](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52094772680) completed successfully using an isolated PostgreSQL 17 service container.
- SQL coverage passed for the core schema, private listing contacts, listing-media schema and Storage RLS, media reservation/finalization/deletion/orphan cleanup, atomic listing drafts, versioned barter offers, bilateral acceptance/completion, offer-scoped conversations, content reports/moderation, competing-offer reservation locking, upload reservation, quotas, eight-media limits and concurrent media uploads.
- The barter-offer SQL draft was normalized to a single `BEGIN`/`COMMIT` transaction. Duplicate appended function blocks and incomplete SQL fragments were removed; the final draft has no duplicate function definitions.
- The concurrency test now captures only offer IDs and successfully proves that two competing offers cannot both reserve the same listing.
- These are reproducible CI results against a disposable PostgreSQL 17 fixture. They do **not** establish that the same drafts have been applied to, or verified against, the hosted beta or production Supabase projects.

## Current release blockers after CI pass

- The development branch's `index.html` is hard-pinned to the isolated beta project `yugxzcfimqkoneqdxvil` and verifies the URL host/ref; it has no production fallback. A reusable build-time environment configuration is still needed before any production release.
- Auth provider, callback/redirect allowlist, CAPTCHA and server-side rate limits are not configured and have not been verified with real staging accounts.
- The listing form still does not complete the live server-side draft workflow in the served page. The tested atomic RPC is a draft artifact, not proof of a connected user journey.
- Media SQL and tests pass, but the live private bucket, Edge Function deployments and end-to-end browser upload/delivery workflow remain unverified.
- Barter SQL and PostgreSQL integration tests pass, but a real browser UI connected to the hosted staging database is not yet verified.
- Chat, report and moderation SQL/RLS tests pass in the isolated fixture; hosted Realtime, moderator bootstrap, real Auth JWTs and operational review queues remain unverified.
- SMS idempotency is still fail-closed: `send-sms/index.ts` injects neither a provider adapter nor the durable idempotency-store adapter. The Postgres adapter and `docs/drafts/sms-webhook-idempotency.sql` are draft-only. No provider, credentials, migration, hosted hook or real SMS send has been configured.
- The main branch still points to `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`. It contains the two previously disclosed unintended commits; no revert was performed because explicit authorization is still required. No deployment was made from them.

**Release decision remains NO-GO for external testers.** The CI pass closes the isolated-code and disposable-PostgreSQL test gate only. It does not close staging configuration, hosted Auth, real media upload, browser integration, moderation operations, backup/restore or owner approval.

## Read-only beta project inventory — 2026-12-27

Supabase project inventory was checked without applying any changes:

- Project `kala-be-kala-beta`, ref `yugxzcfimqkoneqdxvil`, region `eu-central-1`, status `ACTIVE_HEALTHY`, PostgreSQL 17.12.
- Public tables: **0**; migration history: **0**; deployed Edge Functions: **0**; Storage buckets: **0**.
- Supabase security, performance and health checks report complete coverage with no findings at the time of inspection. An empty project with no application schema is not evidence that the planned application policies have been deployed or verified.
- The development page is explicitly pinned to the beta project URL/ref and validates the hostname against that ref. No production URL fallback is present in the current development branch.
- The browser currently embeds the beta publishable key directly. This is a publishable client key, not a service-role secret; nevertheless, a reusable build-time environment configuration is still required before producing separate staging and production artifacts.
- No SQL, migrations, Auth settings, Storage buckets, Edge Functions, secrets, provider credentials or deployments were changed during this inventory.



## Media sanitizer verification and latest branch status — 2026-12-27

**Verified code candidate:** `50f83bd86f43ed8a76557901dcac352beb23a1a8` on `architecture/blueprint-v1`.

- Media validation workflow [52108180026](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52108180026) completed successfully.
- The workflow type-checked the media Edge Functions, production sanitizer and isolated experiment; all succeeded.
- Node service suite: **410 passed, 0 failed**.
- Media validation/reservation/delivery tests: **22 passed, 0 failed**.
- Standard Webhooks signature tests: **2 passed, 0 failed**.
- Production image sanitizer: **6 passed, 0 failed**, including a real EXIF orientation fixture, rotated dimensions, removal of an actual GPS IFD and free-form metadata.
- Isolated sanitizer experiment: **5 passed, 0 failed**. Its orientation fixture was changed from a Magick-generated orientation setting that the JPEG decoder did not recognize to a real EXIF APP1/TIFF orientation segment.
- Root cause and correction: setting the normalized image to `TopLeft` could still write an orientation tag. The sanitizer now sets orientation to `Undefined` after `autoOrient()`, so already-rotated pixels are not accompanied by a stale camera orientation tag. The output test verifies that the EXIF orientation is absent.
- No live Supabase project, Storage bucket, Auth provider, Edge Function deployment, production site or `main` branch was changed.

The exact latest code commit has a successful media-validation workflow. The documentation-only descendant `6036ca22d77571c896d3608280cfadd9d669ff8c` triggered static quality workflow [52108288470](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52108288470), which passed all static guards, security draft guardrails and **410/410 frontend tests**. The disposable PostgreSQL 17 workflow last passed on `a1819c761f02971616da38979c8014cd9544142c`; no SQL draft files have changed since that SQL pass. The hosted beta still has zero public tables, migrations, Edge Functions and Storage buckets, so live integration remains blocked.

**Release decision remains NO-GO for external testers.** The served form still creates a local preview only; the database-backed listing workflow is not mounted. Real Auth, media upload/delivery, barter/chat UI, moderation bootstrap, browser acceptance and backup/restore remain open gates.


## Canonical beta data-model boundary — 2026-12-27

A migration review confirmed that the repository still contains two separate listing/media generations:

- **Canonical beta model:** `public.listings` with UUID identifiers, `listing_wants`, `listing_cash_terms`, and `public.listing_media`. The current marketplace service reads `listings`; the draft submission/media services also use UUID listing identifiers.
- **Legacy model:** `public.ads` with numeric identifiers, `public.ad_contacts`, and `public.ad_media`. The old `ad-media` client service and its Edge Functions target this model.

**Do not treat every file under `supabase/drafts/` as one ordered beta migration.** In particular, `20261222000400_harden_ads_and_add_ad_media.sql` and the following legacy `ad_media` drafts target the numeric `ads` model, not the canonical UUID `listings` model. They are retained for legacy compatibility/regression coverage and must not be applied to the empty beta project as part of the canonical rollout.

The SQL CI workflow deliberately compiles/tests both generations against a disposable fixture. That proves the drafts compile and their isolated tests pass; it does **not** mean both schemas should be installed in staging. Before any hosted beta migration, prepare a reviewed, ordered canonical-only migration manifest, check every dependency and grant, and run it against a disposable Supabase-compatible environment. No live migration was run as part of this review.


## Migration manifest and current CI correction — 2026-12-27

- Canonical-only dependency order is now documented in [`docs/canonical-beta-migration-manifest-v1.md`](canonical-beta-migration-manifest-v1.md). It separates the UUID `listings` / `listing_media` model from legacy numeric `ads` / `ad_media` drafts.
- The legacy grant-hardening file `20261222000100_harden_existing_table_grants.sql` is specifically scoped to `ads` and `ad_contacts`; it is not a general hardening prerequisite for the canonical schema.
- The narrow future-object default ACL draft is a separate optional decision and does not remove PostgreSQL's global default PUBLIC EXECUTE on new functions. Each exposed function still needs explicit execute revocation and intended-role grants.
- Static quality workflow [52108405830](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52108405830) completed successfully on `663827f8a98f327d0effa116d20fcad88c3ec162`.
- Media validation workflow [52108180026](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52108180026) completed successfully on `50f83bd86f43ed8a76557901dcac352beb23a1a8`.
- Disposable PostgreSQL 17 SQL workflow [52094772680](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52094772680) last passed on `a1819c761f02971616da38979c8014cd9544142c`. No SQL draft changed in the later commits, but the latest exact branch head has not yet had a new SQL workflow run.
- Branch `main` remains `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`; no main-branch change, deployment, hosted migration or beta project setting was made.

**Decision remains NO-GO for hosted migrations and tester invitations.** The new manifest resolves the proposed canonical sequence only. It is not approval to execute it.


## Latest verification — 2026-12-27

- Development branch head: `4322f6c5bf9011b2540cb037056fbe888ee31826`.
- Main remains unchanged at `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`; the two previously identified unintended SMS-hook commits are still present on main and have not been reverted or deployed. No new main-branch write was made.
- Moderation SQL compiled and passed disposable PostgreSQL 17 integration tests. The tests cover role-table isolation, rejection of editable `user_metadata` elevation, append-only audit rows, disabled-reviewer denial, target/action compatibility and chat restriction enforcement.
- Static/frontend and media validation workflows passed on the exact commits listed above.
- The moderation view, report form, and services remain disconnected from the public page. No staging/production Supabase schema, Auth settings, buckets, functions or secrets were changed.
- **Release decision remains NO-GO.** Real staging Auth/JWT/RLS/Storage/Realtime integration, browser acceptance, backup/restore and explicit owner approval are still required.


### Reporting UI follow-up — 2026-12-27

- Listing cards now expose a report action and a dedicated accessible report form. The controller validates supported target IDs/reasons and keeps backend errors generic.
- CI frontend tests and static checks passed on commit `02463c2` (run 52139331950); media validation passed on the same candidate (run 52139331988).
- This is UI wiring only. The beta Supabase project remains empty; Auth is disabled, so real report submission is not yet possible. No migration, RPC, Storage, Auth or production change was performed.
- Chat/message report entry point remains deferred until the chat UI exists. Beta remains NO-GO.


## User blocking draft — 2026-12-27

- Added the canonical private user-blocks SQL draft and an isolated PostgreSQL integration test. The blocker identity is derived from the verified JWT; users cannot self-block or read another account's block list.
- Database triggers reject new offers, counteroffer version changes and message inserts in either direction for a blocked pair. Pair-level transaction advisory locks serialize block creation with those writes.
- Blocking does not delete listings, offers, messages or conversation history. Existing conversations remain readable; a client-side read-only state and block-list controls are still pending.
- The SQL draft is ordered after reports/conversations in the canonical migration manifest. It has not been applied to either hosted Supabase project.
- Required next validation: run the PostgreSQL 17 disposable SQL workflow on this exact commit, inspect any failures, then add a dedicated concurrent block-versus-write race test. Beta remains NO-GO.


### Initial barter composer UI — 2026-12-27

- Listing cards now expose an initial barter proposal action. The composer loads only the signed-in user's active, published listings through the owner-scoped RLS policy, allows one or more items, fixes the target listing on the recipient side, and states that cash settlement is outside the platform.
- User-blocking controls are now wired into the page: block listing owner, inspect the private block list, and unblock. The panel remains hidden until opened or used.
- These are frontend wiring changes only. The beta Supabase project remains empty; Auth/RPCs have not been deployed and no live offer/block action can succeed yet. Inbox, counteroffer UI, full Trading Table and browser acceptance remain open. Release remains NO-GO.


### Swap offer inbox UI — 2026-12-27

- Added the user's sent/received offer inbox with current-version Trading Table items, explicit cash payer/payee and bilateral acceptance count.
- Accept/reject eligibility follows the creator of the current version, including counteroffers; withdrawal is available only to the current version creator. Every mutation calls a guarded server RPC.
- Added service/controller/wiring tests for Auth gating, ownership filters, version details, action routing and counteroffer-response direction.
- This remains frontend source only. The beta Supabase project has no deployed offer schema/RPC/Auth; hosted and browser acceptance are untested. Counteroffer creation UI, complete event timeline and chat/notifications remain open. Release remains NO-GO.


### تاریخچه رویداد پیشنهادها — ۱۴۰۵/۱۰/۰۶

- صندوق پیشنهادها اکنون رویدادهای ثبت‌شده در `swap_offer_events` را نیز می‌خواند و به ترتیب زمان نمایش می‌دهد.
- UI فقط نوع رویداد، زمان، نسبت actor به کاربر جاری و دو مقدار عددی مجاز (شماره نسخه و تعداد اقلام) را نمایش می‌دهد؛ JSON خام `details` هرگز به رابط منتقل/نمایش داده نمی‌شود.
- رویدادها تحت RLS پرونده و محدود به دو طرف معامله خوانده می‌شوند؛ هیچ تغییر دیتابیس زنده‌ای انجام نشده است.
- آزمون سرویس، دریافت timeline و پاک‌سازی داده‌های نمایشی را پوشش می‌دهد. آزمون مرورگر و staging هنوز انجام نشده است.


### Counteroffer composer — 2026-12-27

- Added a counteroffer entry point to actionable received versions in the private inbox. The composer loads the signed-in user's active listings and replaces only that user's side of the current Trading Table; the other party's current items are retained.
- The original target listing remains on the recipient side. Cash payer direction is mapped to canonical proposer/recipient identities before calling the existing server RPC adapter.
- The server remains authoritative for membership, current-version responder eligibility, ownership, active listing state, locks and expiry. The UI does not bypass those checks.
- Added mapping tests for proposer/recipient counteroffers, retained target placement, cash direction, current-creator/non-member rejection and invalid amounts. CI and browser execution are pending.
- No SQL draft, hosted Supabase project, Auth configuration, Storage, Edge Function, production deployment or main branch was changed. Beta remains **NO-GO** pending real staging integration and browser acceptance.


### Offer chat UI — 2026-12-27

- Added a private offer conversation panel reachable from eligible inbox cards (pending, countered, accepted, disputed). The existing server RPC creates/returns the single conversation for an offer; database membership RLS remains authoritative.
- UI supports text messages up to 2,000 characters, manual refresh, text-only rendering, per-message reporting, and clearing message cache on close. Attachments are disabled.
- Realtime remains disabled. Supabase requires private-channel authorization through `realtime.messages` RLS and private client channels; configure only after explicit staging approval and test with real Auth JWTs. [Supabase Realtime authorization](https://supabase.com/docs/guides/realtime/authorization).
- Controller tests cover opening eligible offers, terminal-state rejection, send/refresh, duplicate-send prevention, close-time cache clearing and send failures. CI and browser acceptance are pending.
- No hosted Supabase configuration/schema, production, or main branch was changed. Beta remains **NO-GO** pending real Auth/RLS/RPC/Realtime and browser acceptance.


## Re-verification — 2026-12-28

**Verified development head:** `7a8989caf73f70ac79a3f897e6f92544d3d99188` on `architecture/blueprint-v1`.  
**Main:** remains `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`.  
**Release decision:** still **NO-GO**. No hosted schema, Auth settings, Storage buckets, Edge Functions, secrets, deployments, or production changes were made.

### Read-only beta inventory

The isolated beta project was rechecked through read-only project/database inventory:

- Project `kala-be-kala-beta`, ref `yugxzcfimqkoneqdxvil`, region `eu-central-1`, status `ACTIVE_HEALTHY`, PostgreSQL `17.12.0.012`.
- Public tables: **0**.
- Recorded migrations: **0**.
- Deployed Edge Functions: **0**.
- The available read-only Supabase actions in this inspection did not expose a Storage-bucket listing action; the previous 2026-12-27 inventory recorded **0** buckets. Do not treat that prior count as a fresh 2026-12-28 bucket verification.
- Auth provider and redirect settings were not independently readable through the available actions.

### Exact-commit CI

- Static quality workflow [52165194619](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52165194619) passed on this exact head. The Node suite reported **503 tests, 503 passed, 0 failed**; static checks and Supabase draft guardrails also passed.
- SQL draft compilation workflow [52165194617](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52165194617) passed on this exact head. The disposable PostgreSQL 17 job compiled and exercised canonical listing/media, atomic draft, barter, chat, moderation, blocking, notification, quota, and concurrency SQL tests.
- Media validation workflow [52164560781](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52164560781) passed on `b6c32049b86eb472099f6a8eea157fd2acc9fc00`. A GitHub compare of that commit to the verified head shows the only intervening file change is `scripts/sql-test/notifications.sql`; no media/application source changed after the media-validation run. This supports source equivalence for media code, but it is not a new media workflow run on the exact head.

### Listing-form integration boundary

- The repository already contains tested, dependency-injected listing draft/media workflow modules and a safe workflow-state view.
- The served `index.html` intentionally does **not** instantiate them. The form still validates and previews locally; it does not persist a server draft or upload media.
- Keep this boundary unchanged until the canonical-only migration manifest, staging Auth, schema/RLS, private Storage bucket and required Edge Functions have been installed and verified in the isolated beta project. Do not enable a partial no-media submission path as a shortcut.
- The current backend upload allowlist remains JPEG, PNG, WebP, MP4 and WebM; wider local source-format recognition is not a promise of server upload support.

### Next gate

The next meaningful step is controlled staging provisioning and real-account acceptance, not another feature addition. That requires explicit owner approval before any hosted migration, Auth-provider setting, bucket, secret, Edge Function deployment or other hosted write. Until then, continue only with source review, disposable tests and documentation; do not invite external testers.


## Edge Function JWT configuration and exact-candidate CI — 2026-12-28

**Verified development candidate:** `43762a5a8899ba9d151ffcc88bdd6ea7507feb40` on `architecture/blueprint-v1`.

- Static quality workflow [52233291837](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52233291837) completed successfully on this exact commit. Dependency-free static checks, the complete Node test command, and Supabase draft guardrails all completed successfully. The focused `tests/edge-function-jwt-config.test.mjs` is included in that run; the workflow summary does not expose a test count, so no count is asserted here.
- Media validation workflow [52233291859](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52233291859) completed successfully on this exact commit. Edge Function type-checks, sanitizer checks, JavaScript service tests, media validation/reservation/delivery tests, Standard Webhooks signature tests, EXIF/GPS removal tests and the isolated WASM experiment all completed successfully.
- No SQL draft changed in this commit; the latest disposable PostgreSQL 17 SQL workflow remains [52165194617](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52165194617) on the prior SQL candidate. This is not a new SQL workflow run on `43762a5`.
- `supabase/config.toml` now explicitly records Gateway JWT behavior for public UUID media delivery, owner-authenticated UUID media mutations, secret-protected cleanup and the signed Auth SMS hook. The focused test asserts that public delivery still has handler-side visibility/path/signed-URL gates, owner mutations retain JWT and permanent-user checks, and cleanup/SMS retain their compensating secret/signature controls.
- The complete function dependency and staging order is recorded in `docs/edge-function-deployment-matrix-v1.md`. This remains a source/config review only.
- `main` remains `b1da0a135c4aef0c343a1203ba8a806bc9a7b5c2`. No Supabase beta or production project was changed; no migrations, Auth settings, buckets, secrets, Edge Functions, schedules or SMS sends were performed.

**Release decision remains NO-GO.** The served listing form is still preview-only. Real staging Auth, schema/RLS, private Storage, function deployment, two-account browser acceptance and backup/restore remain blocking. No external tester invitation is authorized by these CI results.
