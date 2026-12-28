# Canonical invite-only beta migration manifest — v1

Status: REVIEWED ORDERING DRAFT — NOT EXECUTED
Date: 2026-12-28
Target: isolated Supabase beta project only (`yugxzcfimqkoneqdxvil`)
Production project: explicitly out of scope
Branch reviewed: `architecture/blueprint-v1`
Reviewed branch head: `43762a5a8899ba9d151ffcc88bdd6ea7507feb40`

## Purpose and safety boundary

This manifest defines the intended dependency order for the canonical UUID-based marketplace schema. It is not an instruction to run migrations now. The beta Supabase project was previously inspected read-only and had zero public tables, zero migrations, zero Edge Functions and zero Storage buckets. No live schema or project settings have been changed.

Before any hosted execution:
1. Re-read the beta project ref and verify it is exactly `yugxzcfimqkoneqdxvil`; reject any production ref.
2. Take and verify a restorable backup/snapshot of the beta project.
3. Re-run the complete SQL draft workflow against disposable PostgreSQL 17 on the exact candidate.
4. Review every migration diff, grants, RLS policy and function execute privilege.
5. Prepare an ordered, checksummed migration bundle and a tested rollback/recovery plan.
6. Obtain explicit owner approval for the specific beta-only migration operation.

Never execute this manifest against production.

## Canonical migration order

The following order follows the dependency graph and the current disposable SQL workflow. It intentionally differs from lexical filename order in places.

| Order | File / operation | Dependency and notes |
|---:|---|---|
| 1 | `supabase/drafts/phase1_core_schema.sql` | Foundation: profiles, categories, listings, listing_wants, listing_cash_terms and private helper schema. |
| 2 | `supabase/drafts/20261222001000_atomic_listing_draft.sql` | Adds listing draft fields and the server-validated atomic draft RPC. Requires phase 1 tables. |
| 3 | `supabase/drafts/20261225000200_listing_contact_access.sql` | Private contact storage and controlled reveal; requires profiles/listings. |
| 4 | `supabase/drafts/20261223000100_create_listing_media.sql` | Canonical UUID media metadata; requires listings. |
| 5 | `supabase/drafts/20261223000200_listing_media_reservations_and_finalization.sql` | Upload reservations and finalization; requires listings and listing_media. |
| 6 | `supabase/drafts/20261223000300_listing_media_finalize_quota.sql` | Finalization quota; requires the reservation workflow. |
| 7 | Create private Storage bucket `listing-media` through the Supabase Storage API | Must be created before the Storage policy migration. Exact required settings: private; 52,428,800-byte limit; MIME allowlist exactly image/jpeg, image/png, image/webp, video/mp4, video/webm. Verify bucket metadata before proceeding. This is a separate project-setting action and needs explicit approval. |
| 8 | `supabase/drafts/20261223000400_listing_media_storage_policies.sql` | Requires Supabase Storage tables and the exact pre-created bucket; adds owner/reservation-bound upload and owner read policies. |
| 9 | `supabase/drafts/20261223000500_listing_media_safe_deletion.sql` | Safe deletion and deletion quota; requires canonical media and reservation foundation. |
| 10 | `supabase/drafts/20261223000600_listing_media_orphan_cleanup.sql` | Retryable expired-reservation cleanup; requires reservation table. |
| 11 | `supabase/drafts/20261225000100_swap_offer_engine.sql` | Versioned barter offers; requires listings and atomic listing-draft schema. |
| 12 | `supabase/drafts/20261225000300_offer_conversations.sql` | Offer-scoped conversations/messages; requires swap offer engine. |
| 13 | `supabase/drafts/20261225000400_content-reporting-and-safety.sql` | Reports and moderator safety actions; requires listings, swap offers and conversations. |
| 14 | `supabase/drafts/20261227000100_user_blocking.sql` | Private unilateral blocks and server-side guards for new offers, counteroffers and messages; requires profiles, swap offers and conversations. |
| 15 | `supabase/drafts/20261227000200_private_notifications.sql` | Recipient-scoped notification records, offer-event and message triggers, and authenticated list/count/mark-read RPCs; requires swap offers, offer events, conversations, conversation members/messages, and user blocks. Notifications are derived server-side; message bodies are never copied. |

The ordering above is the proposed canonical sequence, not a claim that hosted integration has been validated. The SQL CI fixture compiles the canonical drafts and tests their behavior in a disposable PostgreSQL environment; it does not provision Supabase Auth, Storage, Realtime, Edge Functions or actual project roles exactly as a hosted beta does.

## Explicitly excluded legacy drafts

Do not include these files in the canonical beta migration bundle:

- `20261222000100_harden_existing_table_grants.sql`: targets legacy `public.ads`, `public.ad_contacts` and their sequence. It is not generic hardening for `listings`.
- `20261222000300_fix_ad_contacts_identity.sql`: repairs the legacy `public.ad_contacts.ad_id` identity defect.
- `20261222000400_harden_ads_and_add_ad_media.sql`
- `20261222000500_storage_ad_media_policies.sql`
- `20261222000600_finalize_ad_media_rpc.sql`
- `20261222000700_safe_media_deletion_and_orphan_queue.sql`
- `20261222000800_add_media_deletion_quota.sql`
- `20261222000900_reserve_ad_media_uploads.sql`

These legacy drafts target the numeric `ads` / `ad_media` model. They remain in the repository for historical compatibility and isolated regression coverage only. Do not mix them with the canonical UUID `listings` / `listing_media` rollout.

## Separate default-privilege decision

`20261222000200_harden_postgres_public_default_privileges.sql` is a separate, optional project-wide security decision. It changes future default table/sequence ACLs for objects created by role `postgres` in schema `public`; it is not a schema prerequisite for the canonical tables. Do not silently bundle it into the canonical migration sequence. If separately approved, apply and verify it before creating new public objects.

Important: the draft's schema-specific default ACL statements do not remove PostgreSQL's global default PUBLIC EXECUTE grant for newly created functions. Each exposed function must explicitly revoke execute from PUBLIC/anon and grant only intended roles in its own migration. Do not assume this file solves function execution exposure.

## Preflight and postflight checklist

- [ ] Confirm project ref is beta `yugxzcfimqkoneqdxvil`, not production `bgybtuydfloufaxmquwr`.
- [ ] Confirm current schema is empty or reconcile any drift; stop on unexpected objects.
- [ ] Verify backup restore, not merely backup creation.
- [ ] Apply/test canonical SQL in disposable PostgreSQL 17 in the exact order above.
- [ ] Verify all SECURITY DEFINER functions have pinned search_path, explicit owner, revoked default execute grants and least-privilege grants.
- [ ] Verify RLS and column grants for anon, user A, user B and service_role.
- [ ] Create and verify private `listing-media` bucket separately before Storage policies.
- [ ] Deploy only reviewed Edge Functions after their code, secrets, JWT behavior and resource limits are separately approved.
- [ ] Verify actual Auth, Storage, signed delivery, deletion, quotas and cross-account denial with real beta accounts.
- [ ] Record schema revision, migration checksums, test evidence, rollback decision and operator.
- [ ] Keep public/main deployment unchanged.

## Current decision

**NO-GO for hosted migration and tester invitations.** This manifest resolves the ordering and legacy/canonical boundary only. The user-blocking draft is included as order 14 and remains unexecuted. It does not close Auth provider configuration, listing UI persistence, live media deployment, offer/chat UI integration, moderator bootstrap, browser acceptance, or backup/restore gates. No live Supabase project or branch was modified while preparing this document.


## Notification migration audit — 2026-12-28

The private notification draft was compared with the dependency graph and the disposable SQL workflow. It belongs after user blocking (order 14), because its triggers query `kala_private.user_blocks`; it also depends on the offer-event and conversation/message tables. The migration and its dedicated test are present in the SQL draft workflow in that order.

The notification draft exposes only authenticated wrapper RPCs; the underlying table and private functions remain inaccessible to client roles. Event recipient IDs are resolved from trusted offer/conversation rows, duplicate events are idempotent, blocked pairs are suppressed, and message content is not persisted in notification records. These properties have disposable PostgreSQL test coverage, not live Supabase verification.

The notification migration is now included in the proposed canonical beta sequence as order 15. This is a documentation correction only: no SQL was applied, no bucket/function/provider was configured, and the beta and production projects remain unchanged.


## Edge Function configuration review — 2026-12-28

The source-level deployment matrix is documented in [`docs/edge-function-deployment-matrix-v1.md`](edge-function-deployment-matrix-v1.md). The public UUID listing-media delivery function is explicitly configured with Gateway JWT verification disabled only because its handler enforces public listing visibility, allowed category, canonical media paths and short-lived signed URLs from the private bucket. Owner upload/finalize/delete functions retain Gateway JWT verification and permanent-user checks. Cleanup is JWT-exempt only behind its dedicated high-entropy secret and bounded server-side cleanup controls. The Auth SMS hook is JWT-exempt only because it verifies the Standard Webhooks signature; it remains unconfigured and non-operational until provider and durable idempotency adapters are approved.

This review added explicit `supabase/config.toml` entries and a focused regression test. It did not deploy or configure any function, secret, bucket, Auth provider or scheduler. Hosted beta and production remain unchanged.
