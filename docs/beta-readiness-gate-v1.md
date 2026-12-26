# Beta readiness gate — Kala be Kala

Status date: 2026-12-27  
Target branch: `architecture/blueprint-v1`  
Reviewed branch head: `21c796c9d2795ad395aed75095210e3a0b11a5c6`  
Production/main reference: `main` at `b612a59ebc4bd84303ced7e6ced7a7cc6e37f641`

## Release decision

**NO-GO for an externally usable beta today.** The current branch is an engineering preview, not a complete marketplace beta. Keep the existing public/main deployment unchanged. Do not merge, deploy, run migrations, enable Auth providers, create buckets, or publish listings as part of this readiness review.

The immediate objective is a small, invite-only staging beta after the blocking gates below pass. Avoid adding optional product features until these gates are closed.

## Verified current state

| Area | Observed state | Beta status |
|---|---|---|
| Homepage and discovery | Persian RTL page, categories, province/city filters, saved-ad UI and marketplace loader exist. | Needs browser/device acceptance |
| Account access | Supabase client is initialized, but provider/redirect configuration is intentionally disabled and sign-in button remains disabled. | BLOCKED |
| Listing form | Validation, category attributes, media selection/preparation, local preview and optional IndexedDB draft are wired. Submit only creates a local preview; it does not persist or publish a listing. | BLOCKED |
| Listing draft backend | Atomic draft RPC and service exist in branch drafts/code, but the served page does not instantiate the submission workflow. | BLOCKED |
| Listing media | Reservation/upload/finalization/delivery/deletion components and tests exist, but the live form is not connected. Live Storage bucket and Edge Function deployment are unverified. | BLOCKED |
| Barter offers | SQL draft and service-side building blocks/tests exist. No verified end-to-end UI-to-live-database offer flow is available. | BLOCKED |
| Conversations | Access/service drafts and tests exist; real Auth/RLS/Realtime integration is not verified for the target environment. | BLOCKED |
| Reporting/moderation | Drafts and design exist; live roles, queues, admin bootstrap and real project policies are not deployed/verified. | BLOCKED |
| Security | Many static and disposable-PostgreSQL tests are authored. They do not prove the live Supabase project's grants, RLS, Storage, Auth or Edge Functions. | BLOCKED |
| CI | Latest static run `52012343904` and SQL run `52012332326` remain queued with no runner/job steps. | BLOCKED |
| Production isolation | No live Supabase migrations/settings or main-branch deployment were changed during this review. | PRESERVED |

## Hard blockers before inviting testers

1. **Staging environment:** provision or identify a separate Supabase staging project. Record project URL, Auth configuration, schema revision, Storage buckets, Edge Function versions, allowed origins and backup/restore procedure. Do not use production for first integration tests.
2. **Auth:** select and configure one usable sign-in method, exact Site URL and redirect allowlist, then verify callback, session persistence, sign-out and account switching using real test accounts.
3. **Listing persistence:** connect the served form to the atomic draft workflow. A successful submit must create an unpublished draft and show explicit saving/upload/retry states. Do not publish automatically.
4. **Media:** deploy and verify the canonical private listing-media bucket and matching Edge Functions in staging. Test actual image/video uploads, signed delivery, deletion, quotas, refresh recovery and cross-account denial. After refresh, ask users to reselect local files that are no longer available.
5. **Barter core:** connect a minimal offer UI to the offer RPCs; verify two-party acceptance, counteroffer, expiry, cancellation, completion, dispute and deterministic listing locks with two real accounts. Confirm the cash-difference direction and IRR units are unambiguous.
6. **Conversation and safety:** verify participant-only chat, message rate limits, report submission, contextual scam warnings and safe handling of links/contact details.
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
- participant-only conversation and contextual safety notices;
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

- The latest observed static workflow run is queued: [run 52012343904](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52012343904).
- The latest observed SQL draft compilation run is queued: [run 52012332326](https://github.com/aronoxin-boop/kala-be-kala/actions/runs/52012332326).
- The branch comparison reports `architecture/blueprint-v1` as diverged from `main` (1130 commits ahead, 2 behind). Do not merge/rebase this branch into main as a beta shortcut. First establish a clean release candidate strategy and review the exact diff.
- All SQL under `supabase/drafts/` remains draft-only until separately reviewed, tested in staging and explicitly approved.

## Operating rule for this phase

Work in this order: staging/auth → listing persistence/media → barter/chat → moderation/security → browser acceptance → release candidate. Fix only blockers and regressions needed for these gates. Every completed item must have a reproducible test result; source code or a design document alone is not proof of readiness.
