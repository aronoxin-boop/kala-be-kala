import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const db = readFileSync(new URL('supabase/drafts/20261222000400_harden_ads_and_add_ad_media.sql', root), 'utf8');
const storage = readFileSync(new URL('supabase/drafts/20261222000500_storage_ad_media_policies.sql', root), 'utf8');
const finalizeRpc = readFileSync(new URL('supabase/drafts/20261222000600_finalize_ad_media_rpc.sql', root), 'utf8');
const deletionRpc = readFileSync(new URL('supabase/drafts/20261222000700_safe_media_deletion_and_orphan_queue.sql', root), 'utf8');
const deletionTest = readFileSync(new URL('scripts/sql-test/media-deletion-and-orphans.sql', root), 'utf8');
const deletionEdge = readFileSync(new URL('supabase/functions/delete-ad-media/index.ts', root), 'utf8');
const deletionQuota = readFileSync(new URL('supabase/drafts/20261222000800_add_media_deletion_quota.sql', root), 'utf8');
const deletionQuotaTest = readFileSync(new URL('scripts/sql-test/media-delete-quota.sql', root), 'utf8');
const cleanupEdge = readFileSync(new URL('supabase/functions/cleanup-ad-media-orphans/index.ts', root), 'utf8');
const atomicListingRpc = readFileSync(new URL('supabase/drafts/20261222001000_atomic_listing_draft.sql', root), 'utf8');
const atomicListingTest = readFileSync(new URL('scripts/sql-test/atomic-listing-draft.sql', root), 'utf8');
const mediaDeliveryEdge = readFileSync(new URL('supabase/functions/get-ad-media-urls/index.ts', root), 'utf8');
const finalizeTest = readFileSync(new URL('scripts/sql-test/media-finalize-rpc.sql', root), 'utf8');
const finalizeEdge = readFileSync(new URL('supabase/functions/finalize-ad-media/index.ts', root), 'utf8');
const plan = readFileSync(new URL('docs/phase1-security-hardening-test-plan.md', root), 'utf8');
const mediaDelivery = readFileSync(new URL('docs/media-upload-finalization-and-delivery-design.md', root), 'utf8');
const moderationRunbook = readFileSync(new URL('docs/first-admin-bootstrap-and-moderation-runbook.md', root), 'utf8');
const listingMediaStorage = readFileSync(new URL('supabase/drafts/20261223000400_listing_media_storage_policies.sql', root), 'utf8');
const listingMediaSchema = readFileSync(new URL('supabase/drafts/20261223000100_create_listing_media.sql', root), 'utf8');
const listingMediaSchemaTest = readFileSync(new URL('scripts/sql-test/listing-media-schema.sql', root), 'utf8');
const listingMediaStorageTest = readFileSync(new URL('scripts/sql-test/listing-media-storage-policies.sql', root), 'utf8');
const listingMediaDeliveryShared = readFileSync(new URL('supabase/functions/_shared/media-delivery.ts', root), 'utf8');
const listingMediaDeliveryTest = readFileSync(new URL('supabase/functions/_shared/media-delivery.test.ts', root), 'utf8');
const listingMediaReserveEdge = readFileSync(new URL('supabase/functions/reserve-listing-media-upload/index.ts', root), 'utf8');
const listingMediaFinalizeEdge = readFileSync(new URL('supabase/functions/finalize-listing-media/index.ts', root), 'utf8');
const listingImageSanitizer = readFileSync(new URL('supabase/functions/_shared/media-image-sanitizer.ts', root), 'utf8');
const listingImageSanitizerTest = readFileSync(new URL('supabase/functions/_shared/media-image-sanitizer.test.ts', root), 'utf8');
const listingMediaDeleteEdge = readFileSync(new URL('supabase/functions/delete-listing-media/index.ts', root), 'utf8');
const listingMediaClient = readFileSync(new URL('src/services/listing-media.js', root), 'utf8');
const listingMediaClientTest = readFileSync(new URL('tests/listing-media-service.test.mjs', root), 'utf8');
const listingDraftClient = readFileSync(new URL('src/services/listing-drafts.js', root), 'utf8');
const listingDraftClientTest = readFileSync(new URL('tests/listing-drafts-service.test.mjs', root), 'utf8');
const sqlDraftWorkflow = readFileSync(new URL('.github/workflows/sql-draft-compile.yml', root), 'utf8');

assert.match(db, /revoke all privileges on table public[.]ads from public, anon, authenticated/i, 'All legacy ads table ACLs, including TRUNCATE, must be revoked before narrow grants');
assert.match(db, /revoke all privileges \([\s\S]*?\)\s*on table public[.]ads from public, anon, authenticated/i, 'Legacy ads column ACLs must also be revoked');
assert.match(db, /revoke all privileges on table public[.]ad_contacts from public, anon, authenticated/i, 'All legacy contact table ACLs must be revoked');
assert.match(db, /DRAFT ONLY/i, 'Database SQL must remain clearly marked as draft');
assert.match(db, /alter column status set default 'draft'/i, 'New ads must default to draft');
assert.match(db, /with check \(owner_id = \(select auth\.uid\(\)\) and status = 'draft'\)/i, 'Client inserts must be restricted to owned drafts');
assert.match(db, /grant update \([\s\S]*?cash_difference\)\s+on public\.ads to authenticated/i, 'Ad UPDATE must be column-scoped');
assert.match(db, /revoke all privileges \(id, title, description, category, city, province,[\s\S]*?owner_id\)[\s\S]*?on table public\.ads from public, anon, authenticated/i, 'Legacy column ACLs must be revoked before narrow grants');
assert.match(db, /revoke all privileges \(ad_id, phone, created_at, updated_at\)[\s\S]*?on table public\.ad_contacts from public, anon, authenticated/i, 'Legacy contact column ACLs must be revoked');
const adsUpdateGrant = db.match(/grant update \(([\s\S]*?)\)\s+on public\.ads to authenticated/i)?.[1] ?? '';
assert.doesNotMatch(adsUpdateGrant, /\b(status|owner_id)\b/i, 'Clients must not update status or owner_id');
assert.match(db, /grant select \(owner_id\) on public\.ads to authenticated/i, 'owner_id must not be exposed to anon');
assert.match(db, /byte_size bigint not null check \(byte_size between 1 and 52428800\)/i, 'Metadata must enforce the 50 MiB file cap');
assert.match(db, /pg_advisory_xact_lock/i, 'The 8-file cap must be concurrency-safe');
assert.match(db, /v_count >= 8/i, 'The 8-file cap must be enforced server-side');
assert.match(db, /security invoker/i, 'The media-limit trigger must not use SECURITY DEFINER');
assert.match(db, /grant select, insert, update, delete on public\.ad_media to service_role/i, 'Only the trusted server role may create validated media metadata');
assert.match(db, /grant select \(id, ad_id, mime_type, byte_size, sort_order, created_at\)\s+on public\.ad_media to anon, authenticated/i, 'Client roles may read display metadata only');
assert.doesNotMatch(db, /grant select on public\.ad_media to (anon|authenticated)/i, 'Client roles must not read private storage_path values');
assert.doesNotMatch(db, /insert\s+into\s+storage\.(buckets|objects)|update\s+storage\.(buckets|objects)|delete\s+from\s+storage\.(buckets|objects)/i, 'Storage metadata must not be mutated directly with SQL');

assert.match(storage, /DRAFT ONLY/i, 'Storage SQL must remain clearly marked as draft');
assert.match(storage, /bucket_id = 'ad-media'/i, 'Policies must be scoped to the intended bucket');
assert.match(storage, /ad_media_storage_owner_upload/i, 'An owner-only upload policy is required');
assert.doesNotMatch(storage, /create policy\s+ad_media_storage_public_read_published/i, 'Private Storage must not allow direct public reads');
assert.match(storage, /short-lived signed URLs/i, 'Published media must be delivered through signed URLs');
assert.match(storage, /ad_media_storage_owner_read/i, 'Owner reads need a separate authenticated policy');
assert.match(storage, /ad_media_storage_owner_delete_draft/i, 'Owner deletion must be draft-scoped');
assert.match(storage, /kala_private\.is_own_finalized_media_path\(name\)/i, 'Direct Storage deletion must be blocked after media finalization');
assert.match(storage, /security definer/i, 'The private path predicate must bypass column-level metadata restrictions narrowly');
assert.match(storage, /set search_path = pg_catalog/i, 'The private path predicate must pin its search_path');
assert.doesNotMatch(storage, /for update\s+to\s+(anon|authenticated)/i, 'No Storage UPDATE/overwrite policy may be created');
assert.match(plan, /JWT واقعی A و B و anon/i, 'The test plan must require real-user JWT tests');
assert.match(plan, /هیچ SQL، bucket، policy یا تنظیمی روی پروژه اصلی اجرا نشده/i, 'The plan must disclose that production was not changed');

assert.equal((storage.match(/create policy /gi) ?? []).length, 3, 'Storage must define exactly three owner-scoped policies without public reads or duplicated fragments');
assert.equal((storage.match(/^commit;$/gim) ?? []).length, 1, 'Storage draft must contain exactly one transaction commit');
assert.match(storage, /v_bucket\.public is distinct from false/i, 'Storage bucket must be verified as private before policies are created');
assert.match(storage, /v_bucket\.file_size_limit is distinct from 52428800/i, 'Storage bucket must enforce the 50 MiB upload cap');
assert.match(storage, /allowed_mime_types/i, 'Storage bucket MIME allowlist must be verified');
assert.match(storage, /storage\.filename\(name\) ~\* '[^']*mp4\|webm/i, 'Upload paths must use a constrained UUID filename and media extension');
assert.match(storage, /a\.owner_id = \(select auth\.uid\(\)\)/i, 'Storage owner policies must bind paths to the authenticated ad owner');

assert.match(mediaDelivery, /magic bytes/i, 'Finalization must validate actual file signatures');
assert.match(mediaDelivery, /idempotent/i, 'Finalize retries must be idempotent');
assert.match(mediaDelivery, /هیچ policy عمومی SELECT/i, 'Private media must not gain public Storage reads');
assert.match(mediaDelivery, /claim انقضا/i, 'Signed URL implementation must honor expiry claims');
assert.match(mediaDelivery, /فایل یتیم/i, 'Failed uploads need orphan cleanup handling');

assert.match(moderationRunbook, /هیچ endpoint عمومی برای bootstrap وجود نداشته باشد/i, 'First admin bootstrap must not be public');
assert.match(moderationRunbook, /user_metadata/i, 'Admin roles must not trust user-editable metadata');
assert.match(moderationRunbook, /FOR UPDATE/i, 'Moderation transitions must serialize concurrent decisions');
assert.match(moderationRunbook, /rollback/i, 'Audit failure must roll back publication');
assert.match(moderationRunbook, /SECURITY DEFINER/i, 'Privileged DB functions need an explicit safe design');
assert.match(moderationRunbook, /EXECUTE/i, 'Function execute grants must be explicitly restricted');
assert.match(moderationRunbook, /JWTهای واقعی/i, 'Moderation must require real JWT integration tests');
assert.match(moderationRunbook, /آخرین admin/i, 'The final active admin must be protected from accidental removal');



assert.match(finalizeRpc, /DRAFT ONLY/i, 'The finalization RPC must remain a draft');
assert.match(finalizeRpc, /security invoker/i, 'The finalization RPC must use invoker privileges');
assert.match(finalizeRpc, /for update/i, 'Finalization must lock the parent ad against concurrent publication');
assert.match(finalizeRpc, /from storage\.objects o/i, 'Finalization must inspect the Storage object row');
assert.match(finalizeRpc, /for key share/i, 'Finalization must lock the uploaded Storage object against concurrent deletion');
assert.match(finalizeRpc, /v_ad_owner is distinct from p_owner_id/i, 'Finalization must verify the supplied owner against the locked ad');
assert.match(finalizeRpc, /v_ad_status is distinct from 'draft'/i, 'Finalization must accept only draft ads');
assert.match(finalizeRpc, /where m\.storage_path = p_storage_path/i, 'Finalization must be idempotent by unique storage path');
assert.match(finalizeRpc, /grant execute[\s\S]*to service_role/i, 'Only the trusted service role may execute the finalization RPC');
assert.match(finalizeRpc, /consume_ad_media_finalize_quota/i, 'The database draft must include a server-side finalization quota');
assert.match(finalizeRpc, /request_count < 20/i, 'The finalization quota must enforce a bounded per-minute count');
assert.match(finalizeTest, /Quota accepted a 21st request/i, 'SQL tests must verify the finalization quota boundary');

assert.doesNotMatch(finalizeRpc, /security definer/i, 'The finalization RPC must not bypass RLS with SECURITY DEFINER');
assert.match(finalizeTest, /Idempotent retry returned a different media UUID/i, 'The SQL test must verify idempotent retries');
assert.match(finalizeTest, /Wrong owner was unexpectedly accepted/i, 'The SQL test must reject a mismatched owner');
assert.match(finalizeTest, /Oversized metadata was unexpectedly accepted/i, 'The SQL test must reject oversized metadata');


assert.match(finalizeEdge, /auth\.getUser\(bearer\[1\]\)/, 'The Edge Function must verify the caller JWT with Auth');
assert.match(finalizeEdge, /pathBelongsToUser\(input\.storagePath, user\.id, input\.adId\)/, 'The Edge Function must reject foreign paths before privileged Storage signing');
assert.match(finalizeEdge, /createSignedUrl\(storagePath, SIGNED_URL_TTL_SECONDS\)/, 'The Edge Function must use a short-lived signed URL for private object inspection');
assert.match(finalizeEdge, /Range: `bytes=0-\$\{HEADER_RANGE_END\}`/, 'The Edge Function must inspect only a bounded byte range');
assert.match(finalizeEdge, /response\.status !== 206/, 'The Edge Function must reject Storage responses that ignore byte-range requests');
assert.match(finalizeEdge, /admin\.rpc\(\s*"finalize_ad_media"/, 'The Edge Function must use the atomic database finalizer');
assert.match(finalizeEdge, /consume_ad_media_finalize_quota/, 'The Edge Function must consume the database-backed request quota');

assert.match(finalizeEdge, /parseAllowedOrigins\(Deno\.env\.get\("ALLOWED_ORIGINS"\)\)/, 'The finalizer must use an exact server-side origin allowlist');
assert.match(finalizeEdge, /origin_not_allowed/, 'The finalizer must reject origins outside its allowlist');
assert.match(finalizeEdge, /responseHeaders\(origin, allowedOrigins\)/, 'CORS headers must be emitted only for configured origins');
assert.doesNotMatch(finalizeEdge, /Access-Control-Allow-Origin["']\s*:\s*["']\*|Access-Control-Allow-Origin.*\*/, 'The finalizer must never use wildcard CORS');

assert.match(finalizeEdge, /readLimitedBody\(req, MAX_BODY_BYTES\)/, 'The Edge Function must bound request-body reads in bytes');
assert.match(finalizeEdge, /contentLength !== null[\s\S]*?\^\[0-9\]\+\$[\s\S]*?Number\(contentLength\) > MAX_BODY_BYTES/, 'The Edge Function must strictly validate declared Content-Length');
assert.match(finalizeEdge, /new TextDecoder\("utf-8", \{ fatal: true \}\)/, 'The Edge Function must reject malformed UTF-8 request bodies');
assert.doesNotMatch(finalizeEdge, /storage\.from\([^)]*\)\.download\(/, 'The Edge Function must not buffer complete media files');
assert.doesNotMatch(finalizeEdge, /console\.(log|error)\(/, 'The Edge Function must not log tokens, signed URLs or user data');


assert.match(deletionRpc, /DRAFT ONLY/i, 'Deletion and cleanup SQL must remain a draft');
assert.match(deletionRpc, /revoke delete on public\.ad_media from public, anon, authenticated/i, 'Clients must not delete finalized media metadata directly');
assert.match(deletionRpc, /deletion_state text not null default 'ready'/i, 'Deletion must hide media before the Storage API call');
assert.match(deletionRpc, /for update/i, 'Deletion claims must lock media rows');
assert.match(deletionRpc, /claim_ad_media_delete/i, 'A trusted deletion claim RPC is required');
assert.match(deletionRpc, /finish_ad_media_delete/i, 'A trusted metadata completion RPC is required');
assert.match(deletionRpc, /release_ad_media_delete/i, 'Failed Storage deletion must be retryable');
assert.match(deletionRpc, /interval '24 hours'/i, 'Orphan cleanup must use a 24-hour grace period');
assert.match(deletionRpc, /skip locked/i, 'Orphan cleanup claims must be concurrency-safe');
assert.match(deletionRpc, /ad_media_orphan_queue/i, 'Orphan cleanup must use a durable retry queue');
assert.match(deletionRpc, /storage\.objects o[\s\S]*?for key share/i, 'Finalization must serialize with orphan cleanup object claims');
assert.doesNotMatch(deletionRpc, /delete\s+from\s+storage\.objects/i, 'Storage objects must never be deleted with SQL');
assert.match(deletionTest, /Failed Storage removal could not release deletion claim/i, 'Deletion test must cover retry release');
assert.match(deletionTest, /Orphan sweep selected unexpected candidates/i, 'Orphan tests must verify candidate filtering');
assert.match(deletionEdge, /auth\.getUser\(bearer\[1\]\)/, 'Deletion endpoint must verify the owner JWT');
assert.match(deletionEdge, /claim_ad_media_delete/i, 'Deletion endpoint must claim metadata before Storage removal');
assert.match(deletionQuota, /DRAFT ONLY/i, 'Deletion quota SQL must remain a draft');
assert.match(deletionQuota, /request_count between 1 and 11/i, 'Deletion quota counter must be bounded');
assert.match(deletionQuota, /interval '1 minute'/i, 'Deletion quota must use a one-minute window');
assert.match(deletionQuota, /grant execute on function public\.consume_ad_media_delete_quota\(uuid\) to service_role/i, 'Only the trusted server role may consume deletion quota');
assert.match(deletionQuotaTest, /accepted an 11th request/i, 'Deletion quota tests must verify the rejection boundary');
assert.match(deletionQuotaTest, /incorrectly shared across users/i, 'Deletion quota tests must verify per-user isolation');
assert.match(deletionEdge, /consume_ad_media_delete_quota/, 'Deletion endpoint must consume quota after Auth verification');
assert.match(deletionEdge, /Retry-After/, 'Deletion endpoint must return Retry-After when rate limited');
assert.match(deletionEdge, /storage\.from\(BUCKET\)\.remove\(\[storagePath\]\)/, 'Deletion endpoint must use Storage API remove');
assert.match(cleanupEdge, /MEDIA_CLEANUP_SECRET/i, 'Orphan cleanup must require a private scheduler secret');
assert.match(cleanupEdge, /claim_ad_media_orphans/i, 'Orphan cleanup must claim a bounded batch');
assert.match(cleanupEdge, /storage\.from\(BUCKET\)\.remove\(\[path\]\)/, 'Orphan cleanup must use Storage API remove');
assert.match(mediaDeliveryEdge, /deletion_state !== "ready"/, 'Media marked for deletion must not receive signed URLs');

assert.match(atomicListingRpc, /DRAFT ONLY/i, 'Atomic listing RPC must remain draft-only');
assert.match(atomicListingRpc, /security definer[\s\S]*?set search_path = ''/i, 'Private atomic implementation must pin an empty search_path');
assert.match(atomicListingRpc, /v_user_id := auth\.uid\(\)/i, 'Listing owner must come from auth.uid()');
assert.match(atomicListingRpc, /status, published_at, deleted_at[\s\S]*?'draft', null, null/i, 'New listings must be created as unpublished drafts');
assert.match(atomicListingRpc, /revoke insert on table public\.listings, public\.listing_wants,[\s\S]*?listing_cash_terms from public, anon, authenticated/i, 'Direct client INSERT must be revoked');
assert.match(atomicListingRpc, /grant execute on function public\.create_listing_draft[\s\S]*?to authenticated/i, 'Only authenticated users may call the public wrapper');
assert.match(atomicListingRpc, /p_cash_amount_minor bigint/i, 'RPC cash amount must be explicit integer rials');
assert.match(atomicListingRpc, /validate_listing_category_attributes/i, 'Category attributes must be validated by the database RPC');
assert.match(atomicListingRpc, /p_category_attributes jsonb/i, 'Category attributes must be passed as JSONB');
assert.match(atomicListingRpc, /category_attributes/i, 'Category attributes must be persisted on listings');
assert.match(atomicListingRpc, /category_attributes_version smallint not null default 1/i, 'Listing category attributes must persist a schema version');
assert.match(atomicListingRpc, /p_category_attributes_version smallint default 1/i, 'The atomic RPC must accept an explicit category attribute version');
assert.match(atomicListingRpc, /Unsupported category attributes version/i, 'The RPC must reject unknown category attribute versions');
assert.match(atomicListingRpc, /returns jsonb[\s\S]*?v_normalized jsonb/i, 'Server validation must return normalized category attributes');
assert.match(atomicListingTest, /Unsupported category attribute version unexpectedly accepted/i, 'SQL tests must reject unknown category attribute versions');
assert.match(atomicListingTest, /Category attributes version was not persisted/i, 'SQL tests must verify category attribute version persistence');
assert.match(atomicListingRpc, /grant select \(category_attributes_version\) on public[.]listings to anon, authenticated/i, 'Clients may read but not mutate the category schema version');
assert.match(atomicListingTest, /Category attribute text was not normalized before persistence/i, 'SQL tests must verify server-side text normalization');
for (const slug of ['real-estate','vehicles','digital','home-appliances','agriculture-industry','business','other']) {
  assert.match(atomicListingTest, new RegExp("'" + slug + "'"), `SQL tests must include a valid ${slug} attribute payload`);
}
assert.match(atomicListingRpc, /drop function if exists public[.]create_listing_draft/i, 'The draft RPC replacement must drop dependent wrappers before changing signatures');
assert.match(atomicListingRpc, /drop function if exists kala_private[.]validate_listing_category_attributes/i, 'The validator return type must be safely replaceable in isolated environments');
assert.match(atomicListingTest, /User B can read A private draft/i, 'Atomic listing tests must cover cross-user isolation');
assert.match(atomicListingRpc, /auth[.]jwt\(\) ->> 'is_anonymous' is distinct from 'false'/i, 'Listing draft RPC must reject anonymous Auth users');
assert.match(atomicListingTest, /Anonymous Auth unexpectedly created a listing draft/i, 'SQL tests must reject anonymous Auth listing creation');
assert.match(atomicListingTest, /\"is_anonymous\":true/i, 'Listing SQL tests must model an anonymous Auth JWT explicitly');
assert.equal((atomicListingTest.match(/\"is_anonymous\":false/g) ?? []).length, 4, 'Each normal listing SQL test session must set permanent-account JWT claims');
assert.ok(sqlDraftWorkflow.indexOf('Compile UUID listing media reservations and finalization') < sqlDraftWorkflow.indexOf('Compile private UUID listing media Storage policies'), 'Storage policy compilation must follow creation of the reservation table');
assert.match(atomicListingTest, /partial parent listing/i, 'Atomic listing tests must verify rollback after child failure');
assert.match(atomicListingTest, /direct listing INSERT path/i, 'Atomic listing tests must verify direct INSERT revocation');
assert.match(atomicListingTest, /Unknown category attribute unexpectedly accepted/i, 'SQL tests must reject unknown category attribute keys');
assert.match(atomicListingTest, /Text value for numeric attribute unexpectedly accepted/i, 'SQL tests must reject incorrect attribute JSON types');
assert.match(atomicListingTest, /Out-of-range year unexpectedly accepted/i, 'SQL tests must enforce numeric attribute bounds');
assert.match(atomicListingTest, /Unknown select option unexpectedly accepted/i, 'SQL tests must enforce select option allowlists');
assert.match(atomicListingTest, /authenticated cannot execute the listing draft RPC/i, 'SQL tests must verify the authenticated RPC grant using the full JSONB signature');
assert.match(atomicListingTest, /authenticated can directly mutate category attributes/i, 'SQL tests must prevent direct client mutation of category attributes');
assert.match(atomicListingTest, /JSON null category attribute unexpectedly accepted/i, 'SQL tests must reject JSON null attribute values');
assert.match(atomicListingTest, /Boolean category attribute unexpectedly accepted/i, 'SQL tests must reject boolean attribute values');
assert.match(atomicListingTest, /Array category attributes unexpectedly accepted/i, 'SQL tests must reject non-object attribute payloads');
assert.match(atomicListingTest, /Blank category attribute unexpectedly accepted/i, 'SQL tests must reject blank text attribute values');
assert.match(atomicListingTest, /[\"]make[\"]:[\"]Toyota[\"],[\"]unexpected[\"]:[\"]value[\"]/i, 'SQL tests must cover an unknown key alongside an otherwise valid vehicle attribute');
assert.match(atomicListingTest, /Unknown enum option unexpectedly accepted/i, 'SQL tests must reject unsupported enum values');
assert.match(atomicListingTest, /Fractional integer attribute unexpectedly accepted/i, 'SQL tests must reject fractional values for integer attributes');
assert.match(atomicListingTest, /Oversized category attribute object unexpectedly accepted/i, 'SQL tests must enforce the category attribute key-count limit');
assert.match(atomicListingTest, /execute \$ddl\$[\s\S]*?create or replace function public[.]test_fail_listing_want_insert/i, 'Rollback test trigger function must be created through dynamic SQL inside the DO block');
assert.match(atomicListingTest, /execute 'create trigger test_fail_listing_want_insert/i, 'Rollback test trigger must be created through dynamic SQL');
assert.match(atomicListingTest, /exception when sqlstate '75001'/i, 'Rollback test must catch only the deliberate child-trigger failure');
assert.match(atomicListingTest, /if not v_trigger_failed then[\s\S]*?Forced child insert failure did not occur/i, 'Rollback test must fail if the injected child failure never happens');

const barterConcurrencyTest = readFileSync(new URL('scripts/sql-test/barter-offer-concurrency.sh', root), 'utf8');
assert.match(barterConcurrencyTest, /pg_sleep\(1[.]0\)/i, 'Concurrency test must hold the shared listing lock long enough to overlap requests');
assert.match(barterConcurrencyTest, /wait "\$PID_ONE"/i, 'Concurrency test must await both independent database sessions');
assert.match(barterConcurrencyTest, /1\|1\|1\|1\|1/, 'Concurrency test must assert exactly one offer wins the shared listing');
assert.match(barterConcurrencyTest, /Concurrent barter acceptance passed/i, 'Concurrency test must report its success condition');

const contactAccess = readFileSync(new URL('docs/contact-and-chat-access-v1.md', root), 'utf8');
const databaseSchema = readFileSync(new URL('docs/database-schema-v1.md', root), 'utf8');
const rlsPlan = readFileSync(new URL('docs/phase1-rls-test-plan.md', root), 'utf8');
assert.match(contactAccess, /مهمان \*\*نمی‌تواند شماره تماس فروشنده را ببیند/i, 'Contact policy must deny phone access to guests');
assert.match(contactAccess, /is_anonymous/i, 'Contact policy must exclude anonymous Auth sessions');
assert.match(contactAccess, /هیچ `GRANT SELECT` مستقیم/i, 'Contact policy must prohibit direct contact-table reads');
assert.match(contactAccess, /فقط گفتگوهای مجاز/i, 'Chat policy must scope messages to authorized conversations');
assert.match(contactAccess, /Realtime/i, 'Chat policy must protect Realtime subscriptions');
assert.match(databaseSchema, /فقط شماره یک آگهی فعال از RPC تک‌آگهی پس از ورود واقعی/i, 'Schema access matrix must require sign-in for contact reveal');
assert.match(rlsPlan, /anonymous Auth/i, 'RLS test plan must test anonymous Auth separately from anon role');
assert.match(rlsPlan, /subscribe به Realtime بدون عضویت/i, 'RLS test plan must test unauthorized Realtime access');

const listingContacts = readFileSync(new URL('supabase/drafts/20261225000200_listing_contact_access.sql', root), 'utf8');
const listingContactsTest = readFileSync(new URL('scripts/sql-test/listing-contacts-access.sql', root), 'utf8');
const sqlFixture = readFileSync(new URL('scripts/sql-test/fixture.sql', root), 'utf8');
assert.match(listingContacts, /create table if not exists kala_private[.]listing_contacts/i, 'Contact numbers must be stored in a private schema');
assert.match(listingContacts, /create table if not exists kala_private[.]contact_reveal_events/i, 'Contact reveals must have a private audit trail');
assert.match(listingContacts, /security definer[\s\S]*?set search_path = ''/i, 'Privileged contact functions must use an empty search_path');
assert.match(listingContacts, /auth[.]jwt\(\) ->> 'is_anonymous'[\s\S]*?is distinct from 'false'/i, 'Contact RPCs must reject anonymous Auth users');
assert.match(listingContacts, /grant execute on function public[.]get_listing_contact\(uuid\) to authenticated/i, 'Only authenticated users may call the contact reveal RPC');
assert.match(listingContacts, /revoke all on function public[.]get_listing_contact\(uuid\) from public,anon,authenticated/i, 'Contact reveal RPC must revoke default PUBLIC and anon execution');
assert.match(listingContacts, /v_recent_count>=30/i, 'Contact reveal must enforce a server-side hourly rate limit');
assert.match(listingContacts, /pg_advisory_xact_lock/i, 'Contact reveal rate limit must be concurrency-safe');
assert.match(listingContactsTest, /Anonymous Auth user unexpectedly viewed a contact/i, 'SQL test must reject anonymous Auth users');
assert.match(listingContactsTest, /Third party unexpectedly changed the listing contact/i, 'SQL test must reject cross-owner contact mutation');
assert.match(listingContactsTest, /Contact reveal hourly quota was not enforced/i, 'SQL test must enforce contact reveal quota');
assert.match(sqlFixture, /CREATE FUNCTION auth[.]jwt\(\)/i, 'Disposable fixture must model verified JWT claims');

const offerConversations = readFileSync(new URL('supabase/drafts/20261225000300_offer_conversations.sql', root), 'utf8');
const offerConversationTest = readFileSync(new URL('scripts/sql-test/offer-conversations-access.sql', root), 'utf8');
assert.match(offerConversations, /create table if not exists public[.]conversations/i, 'Chat must be represented by an offer-scoped conversation');
assert.match(offerConversations, /offer_id uuid not null unique references public[.]swap_offers/i, 'Each offer must have at most one conversation');
assert.match(offerConversations, /create policy messages_member_read/i, 'Message reads must be restricted by conversation membership');
assert.match(offerConversations, /kala_private[.]is_conversation_member/i, 'RLS must verify membership through the private helper');
assert.match(offerConversations, /create or replace function kala_private[.]open_offer_conversation/i, 'Conversation creation must be server controlled');
assert.match(offerConversations, /create or replace function kala_private[.]send_conversation_message/i, 'Message sending must be server controlled');
assert.match(offerConversations, /v_user_id not in \(v_proposer_id,v_recipient_id\)/i, 'Only the offer parties may open a conversation');
assert.match(offerConversations, /v_recent_count>=20/i, 'Message sending must be rate limited server-side');
const sendMessageRoutine = offerConversations.slice(
  offerConversations.indexOf('create or replace function kala_private.send_conversation_message'),
  offerConversations.indexOf('$function$;', offerConversations.indexOf('create or replace function kala_private.send_conversation_message')) + 11
);
const offerRowLock = sendMessageRoutine.indexOf('from public.swap_offers o where o.id=v_offer_id for update');
const conversationRowLock = sendMessageRoutine.indexOf('perform 1 from public.conversations c');
assert.ok(
  offerRowLock >= 0 && conversationRowLock > offerRowLock,
  'Message sending must lock the offer before the conversation to match conversation opening and avoid lock-order deadlocks'
);
assert.match(sendMessageRoutine, /perform 1 from public[.]conversations c[\s\S]*?for update/i, 'Message sending must lock the conversation after the offer and recheck membership');
assert.match(offerConversations, /revoke all on table public[.]conversations,public[.]conversation_members,public[.]messages/i, 'Clients must not receive direct conversation table write grants');
assert.match(offerConversationTest, /Third party can read messages/i, 'SQL test must verify third-party message privacy');
assert.match(offerConversationTest, /Anonymous Auth unexpectedly opened a conversation/i, 'SQL test must reject anonymous Auth for chat');
assert.match(offerConversationTest, /Message send rate limit was not enforced/i, 'SQL test must verify message rate limiting');



console.log('Supabase draft static checks passed. These checks are textual guardrails, not SQL compilation or RLS integration tests.');

const barterOffers = readFileSync(new URL('supabase/drafts/20261225000100_swap_offer_engine.sql', root), 'utf8');

assert.match(barterOffers, /DRAFT ONLY/i, 'Barter offer SQL must remain draft-only');
for (const table of ['swap_offers','swap_offer_versions','swap_offer_items','swap_offer_cash_terms','swap_offer_acceptances','swap_offer_events','swap_offer_completions','swap_offer_cancellations']) {
  assert.match(barterOffers, new RegExp('create table if not exists public\\.' + table + '\\b','i'), `Missing barter table: ${table}`);
}
assert.match(barterOffers, /create table if not exists kala_private[.]swap_offer_listing_locks/i, 'Active listing locks must remain in the private schema');
assert.match(barterOffers, /primary key[\s\S]*?listing_id uuid primary key/i, 'Each listing must have at most one active offer lock');
assert.match(barterOffers, /enable row level security/i, 'Offer tables must enable RLS');
assert.match(barterOffers, /swap_offers_party_read/i, 'Offer reads must be party-scoped');
assert.match(barterOffers, /is_swap_version_member/i, 'Child rows must be party-scoped through a private membership helper');
assert.match(barterOffers, /security definer[\s\S]*?set search_path = ''/i, 'Privileged offer routines must pin an empty search_path');
assert.match(barterOffers, /auth[.]uid\(\)/i, 'Offer routines must derive caller identity from auth.uid');
assert.match(barterOffers, /for update of o/i, 'Counteroffers must serialize on the parent offer row');
assert.match(barterOffers, /order by 1[\s\S]*?for update/i, 'Submission must lock listings in deterministic order');
assert.match(barterOffers, /from public[.]listings l where l[.]id=p_target_listing_id;[\s\S]*?-- Serialize all involved listings in a stable order/i, 'Initial target lookup must not pre-lock one listing outside the deterministic lock order');
assert.match(barterOffers, /unique \(version_id, listing_id\)/i, 'A listing may occur only once per offer version');
assert.match(barterOffers, /target listing must remain on recipient side/i, 'Target listing must remain on recipient side');
assert.match(barterOffers, /Both sides must contribute at least one listing/i, 'Both parties must contribute assets');
assert.match(barterOffers, /coalesce\(p_cash->>'payer_side',''\) not in \('proposer','recipient'\)/i, 'Cash terms must reject a missing payer side under SQL NULL semantics');
assert.match(barterOffers, /pg_catalog[.]substring\(coalesce\(p_cash->>'amount_minor',''\), '\^\[1-9\]\[0-9\]\{0,17\}'\) is distinct from coalesce\(p_cash->>'amount_minor',''\) then/i, 'Cash amount must be a positive, bounded integer string and must reject null');
assert.doesNotMatch(barterOffers, /amount_minor',''\) !~ '\^\[1-9\]\[0-9\]\{0,17\}[^$]/i, 'Cash amount validation must not contain a truncated regular expression');
assert.match(barterOffers, /swap_offer_acceptances[\s\S]*?primary key \(version_id, user_id\)/i, 'Acceptance must be unique per party and version');
assert.match(barterOffers, /insert into kala_private[.]swap_offer_listing_locks/i, 'Final acceptance must reserve all listings atomically');
assert.match(barterOffers, /update public[.]listings set status='reserved'/i, 'Final acceptance must reserve source listings');
assert.match(barterOffers, /awaiting_other_party/i, 'One-sided acceptance must not finalize a trade');
assert.match(barterOffers, /grant execute on function public[.]submit_swap_offer[\s\S]*to authenticated/i, 'Offer submission RPC must be granted only to authenticated users');
assert.match(barterOffers, /grant execute on function public[.]accept_swap_offer[\s\S]*to authenticated/i, 'Offer acceptance RPC must be granted only to authenticated users');
assert.doesNotMatch(barterOffers, /grant (insert|update|delete|all) on table public[.]swap_offer/i, 'Clients must not directly mutate offer tables');
assert.equal((barterOffers.match(/^commit;$/gim) ?? []).length, 1, 'Barter offer draft must contain one transaction commit');

const barterOfferTest = readFileSync(new URL('scripts/sql-test/barter-offer-engine.sql', root), 'utf8');
assert.match(barterOfferTest, /Cash terms without payer_side were unexpectedly accepted/i, 'SQL test must reject cash terms with a missing payer side');
assert.match(barterOfferTest, /Cash terms without an amount were unexpectedly accepted/i, 'SQL test must reject cash terms with a missing amount');
assert.match(barterOffers, /swap_offer_completions/i, 'Bilateral completion confirmations must be persisted');
assert.match(barterOffers, /create policy swap_completions_party_read/i, 'Completion confirmations must be party-readable only');
assert.match(barterOffers, /grant select \(version_id, user_id, confirmed_at\)[\s\S]*on public[.]swap_offer_completions to authenticated/i, 'Participants must be able to read bilateral completion confirmations');
assert.match(barterOffers, /create or replace function kala_private[.]complete_swap_offer/i, 'A transactional bilateral completion routine is required');
assert.match(barterOffers, /Accepted offer is missing one or more active listing locks/i, 'Completion must fail closed when any reserved listing lock is missing');
assert.match(barterOfferTest, /Completion unexpectedly succeeded with a missing active listing lock/i, 'SQL test must verify completion refuses a missing active lock');
assert.match(barterOffers, /create or replace function kala_private[.]dispute_swap_offer/i, 'Dispute reporting must be available for accepted offers');
assert.match(barterOffers, /delete from kala_private[.]swap_offer_listing_locks/i, 'Successful bilateral completion must release listing locks');
assert.match(barterOffers, /Locks deliberately remain until an audited administrative resolution/i, 'Disputed trades must retain locks pending controlled resolution');
assert.match(barterOfferTest, /Counteroffer must append version 2/i, 'SQL test must verify immutable counteroffer versioning');
assert.match(barterOfferTest, /One-sided acceptance must not finalize offer/i, 'SQL test must verify one-sided acceptance does not finalize');
assert.match(barterOfferTest, /All three listings must be locked/i, 'SQL test must verify atomic reservation of all trade assets');
assert.match(barterOfferTest, /Two confirmations must complete the trade/i, 'SQL test must verify bilateral completion');
assert.match(barterOfferTest, /Unrelated user can read an offer/i, 'SQL test must verify third-party offer privacy');

assert.match(barterOffers, /create or replace function kala_private[.]reject_swap_offer/i, 'Recipient-side rejection must be implemented');
assert.match(barterOffers, /create or replace function kala_private[.]withdraw_swap_offer/i, 'Current-version creator withdrawal must be implemented');
assert.match(barterOffers, /create or replace function kala_private[.]expire_swap_offer/i, 'Participants must be able to close stale offers as expired');
assert.match(barterOffers, /create or replace function kala_private[.]cancel_swap_offer/i, 'Accepted trade cancellation must require bilateral confirmation');
assert.match(barterOffers, /get diagnostics v_inserted = row_count/i, 'Repeated cancellation confirmations must be idempotent');
assert.match(barterOffers, /swap_cancellations_party_read/i, 'Cancellation confirmations must be party-readable only');
assert.match(barterOffers, /update public[.]listings[\s\S]*then 'archived'[\s\S]*else 'active'/i, 'Cancellation must restore eligible listings and archive expired/deleted ones');

assert.match(barterOffers, /grant execute on function public[.]reject_swap_offer[\s\S]*to authenticated/i, 'Rejection RPC must be granted only to authenticated users');
assert.match(barterOffers, /grant execute on function public[.]withdraw_swap_offer[\s\S]*to authenticated/i, 'Withdrawal RPC must be granted only to authenticated users');
assert.match(barterOfferTest, /Withdrawal did not close the open proposal cleanly/i, 'SQL test must verify creator withdrawal');
assert.match(barterOfferTest, /Rejection did not close the open proposal cleanly/i, 'SQL test must verify recipient rejection');
assert.match(barterOfferTest, /Recipient unexpectedly withdrew the proposer-owned offer/i, 'SQL test must verify withdrawal authorization');
assert.match(barterOfferTest, /One-sided cancellation must preserve accepted state and listing locks/i, 'SQL test must verify one-sided cancellation does not release assets');
assert.match(barterOfferTest, /Bilateral cancellation must close the offer and release locks/i, 'SQL test must verify mutual cancellation');
assert.match(barterOfferTest, /Bilateral cancellation must restore eligible listings/i, 'SQL test must verify listing restoration after mutual cancellation');
assert.match(barterOfferTest, /Repeated cancellation clicks must not duplicate audit events/i, 'SQL test must verify idempotent cancellation retries');
assert.match(barterOfferTest, /Unrelated user can read cancellation confirmations/i, 'SQL test must verify cancellation privacy');
assert.match(barterOfferTest, /Expired offer must close exactly once/i, 'SQL test must verify lazy expiry and idempotency');
assert.equal((barterOffers.match(/if v_user is null or auth[.]jwt\(\) ->> 'is_anonymous' is distinct from 'false' then/gi) ?? []).length, 8, 'Every barter RPC must reject anonymous Auth users');
assert.match(barterOfferTest, /Anonymous Auth unexpectedly accepted a barter offer/i, 'SQL test must reject anonymous Auth acceptance');
assert.match(barterOfferTest, /Anonymous Auth unexpectedly created a barter offer/i, 'SQL test must reject anonymous Auth offer creation');
assert.match(barterOfferTest, /\"is_anonymous\":true/i, 'SQL tests must model an anonymous Auth JWT explicitly');
assert.equal((barterOfferTest.match(/request[.]jwt[.]claim[.]sub/g) ?? []).length, (barterOfferTest.match(/\"is_anonymous\":false/g) ?? []).length, 'Each normal barter test session must set permanent-account JWT claims');
assert.equal((barterConcurrencyTest.match(/request[.]jwt[.]claim[.]sub/g) ?? []).length, (barterConcurrencyTest.match(/\"is_anonymous\":false/g) ?? []).length, 'Each concurrent barter test session must set permanent-account JWT claims');



const contentReports = readFileSync(new URL('supabase/drafts/20261225000400_content-reporting-and-safety.sql', root), 'utf8');
const contentReportTest = readFileSync(new URL('scripts/sql-test/content-reporting-and-safety.sql', root), 'utf8');
const reportClient = readFileSync(new URL('src/services/content-reports.js', root), 'utf8');
const reportClientTest = readFileSync(new URL('tests/content-reports-service.test.mjs', root), 'utf8');
assert.match(contentReports, /create table if not exists kala_private[.]content_reports/i, 'Abuse reports must remain in a private schema');
assert.match(contentReports, /create table if not exists kala_private[.]ad_reviewers/i, 'Moderator identities must be bootstrapped privately');
assert.match(contentReports, /fetish_or_sexualized_exchange/i, 'Report reasons must include fetish-coded sexualized exchanges');
assert.match(contentReports, /unwanted_sexual_message/i, 'Report reasons must include unwanted sexual messages');
assert.match(contentReports, /minor_safety/i, 'Report reasons must include urgent minor-safety escalation');
assert.match(contentReports, /message_body.*m[.]body/i, 'Reported message context must be preserved for authorized review');
assert.match(contentReports, /pg_advisory_xact_lock/i, 'Report rate limits must be serialized per reporter');
const submitReportRoutine = contentReports.slice(
  contentReports.indexOf('create or replace function kala_private.submit_content_report'),
  contentReports.indexOf('$function$;', contentReports.indexOf('create or replace function kala_private.submit_content_report')) + 11
);
const reportLockIndex = submitReportRoutine.indexOf('pg_advisory_xact_lock');
const duplicateRecheckIndex = submitReportRoutine.indexOf('select r.id into v_existing', reportLockIndex);
const reportQuotaIndex = submitReportRoutine.indexOf('select count(*) into v_hour_count');
assert.ok(
  reportLockIndex >= 0 && duplicateRecheckIndex > reportLockIndex && reportQuotaIndex > duplicateRecheckIndex,
  'Concurrent duplicate report submissions must be rechecked under the reporter lock before consuming quota'
);
assert.match(contentReports, /v_hour_count>=5 or v_day_count>=15/i, 'Report submission must have hourly and daily limits');
assert.match(contentReports, /create or replace function kala_private[.]get_moderation_report_queue/i, 'Moderators need a controlled report queue');
assert.match(contentReports, /create or replace function kala_private[.]resolve_content_report/i, 'Moderator actions must be server controlled');
assert.match(contentReports, /'hide_listing','hide_message','restrict_chat'/i, 'Moderation must support hiding listings/messages and restricting chat');
assert.match(contentReports, /create trigger enforce_chat_restriction_before_message/i, 'Chat restrictions must be enforced at the database insert boundary');
assert.match(contentReports, /create trigger content_report_events_append_only/i, 'Moderation audit events must reject updates and deletes');
assert.match(contentReports, /raise exception using errcode='55000',message='Content report audit events are append-only'/i, 'Audit immutability must be enforced in the database');
assert.match(contentReports, /get diagnostics v_affected_rows = row_count/i, 'Moderation actions must verify that the target mutation actually took effect');
assert.match(contentReports, /Reported listing could not be hidden/i, 'Missing or unavailable listings must not be recorded as successfully hidden');
assert.match(contentReports, /Reported message could not be hidden/i, 'Missing messages must not be recorded as successfully hidden');
assert.match(contentReports, /v_report.target_kind<>'message'[\s\S]*?Chat restriction must be between/i, 'Chat restrictions must be limited to reports on messages');
assert.match(contentReports, /from kala_private[.]ad_reviewers r[\s\S]*?for share/i, 'Moderation decisions must lock the reviewer role against concurrent revocation');
const moderatorPredicate = contentReports.slice(
  contentReports.indexOf('create or replace function kala_private.is_enabled_moderator'),
  contentReports.indexOf('$function$;', contentReports.indexOf('create or replace function kala_private.is_enabled_moderator')) + 11
);
assert.doesNotMatch(moderatorPredicate, /user_metadata|raw_user_meta_data/i, 'Moderator authorization must never trust user-editable metadata');
assert.match(contentReportTest, /Disabled moderator unexpectedly retained queue access/i, 'SQL tests must verify disabled reviewers immediately lose access');
assert.match(contentReportTest, /Authenticated role unexpectedly has direct reviewer-table privileges/i, 'SQL tests must prove reviewer roles cannot be self-assigned through table access');
assert.match(contentReportTest, /Authenticated role unexpectedly has audit mutation privileges/i, 'SQL tests must prove clients cannot mutate moderation audit events');
assert.match(contentReportTest, /Content report audit event was unexpectedly updated/i, 'SQL tests must verify append-only audit updates are blocked');
assert.match(contentReportTest, /Content report audit event was unexpectedly deleted/i, 'SQL tests must verify append-only audit deletes are blocked');
assert.match(contentReportTest, /A report alone must not automatically hide a listing/i, 'SQL test must prevent automatic punishment on a single report');
assert.match(contentReportTest, /normal shoe-for-shoe exchange with a box must not be automatically flagged/i, 'Ordinary shoe barter must not be treated as sexual abuse without context');
assert.match(contentReportTest, /Report rate limit was not enforced/i, 'SQL test must verify per-user report rate limits');
assert.match(contentReportTest, /Non-member unexpectedly reported a private chat message/i, 'SQL test must enforce conversation membership for message reports');
assert.match(contentReportTest, /Hiding the message destroyed its private evidence snapshot/i, 'SQL test must preserve original message evidence after hiding');
assert.match(contentReportTest, /Restricted user unexpectedly sent a message/i, 'SQL test must enforce moderator chat restrictions');
assert.match(reportClient, /is_anonymous !== false/i, 'Client reporting must require a permanent Auth account');
assert.match(reportClient, /submit_content_report/i, 'Client must submit reports through the controlled RPC');
assert.match(reportClientTest, /requires a permanent account/i, 'Client tests must reject anonymous Auth users');
assert.match(reportClientTest, /fetish_or_sexualized_exchange/i, 'Client tests must cover sexualized-exchange reporting');
assert.match(listingMediaSchema, /auth[.]jwt\(\) ->> 'is_anonymous'\) = 'false'/i, 'Owner-only media metadata reads must reject anonymous Auth users');
assert.match(listingMediaSchemaTest, /Anonymous Auth unexpectedly read owner draft media metadata/i, 'SQL tests must reject anonymous Auth reads of owner media metadata');
assert.match(listingMediaStorage, /create or replace function kala_private[.]can_upload_listing_media/i, 'Storage reservation helper must live in the non-exposed private schema');
assert.match(listingMediaStorage, /security definer[\s\S]*?set search_path = ''/i, 'The reservation helper must use a pinned empty search_path');
assert.match(listingMediaStorage, /alter function kala_private[.]can_upload_listing_media\(text\) owner to postgres/i, 'The privileged Storage reservation helper must have a deterministic postgres owner');
assert.match(listingMediaStorage, /auth[.]jwt\(\) ->> 'is_anonymous' is distinct from 'false'/i, 'Storage upload helper must reject anonymous Auth users');
assert.match(listingMediaStorage, /r[.]state = 'reserved'[\s\S]*?r[.]expires_at > pg_catalog[.]clock_timestamp\(\)/i, 'Storage upload helper must require an unexpired reservation');
assert.match(listingMediaStorage, /kala_private[.]can_upload_listing_media\(name\)/i, 'Storage INSERT policy must bind uploads to a live reservation through the private helper');
assert.doesNotMatch(listingMediaStorage, /public[.]can_upload_listing_media/i, 'Storage reservation helper must not be exposed in the public schema');
assert.match(listingMediaStorage, /auth[.]jwt\(\) ->> 'is_anonymous'\) = 'false'/i, 'Storage owner reads must reject anonymous Auth sessions');
assert.match(listingMediaStorageTest, /unexpectedly uploaded without a reservation/i, 'Storage integration test must reject uploads without reservations');
assert.match(listingMediaStorageTest, /unexpectedly used an expired media reservation/i, 'Storage integration test must reject expired reservations');
assert.match(listingMediaStorageTest, /Anonymous Auth unexpectedly uploaded reserved media/i, 'Storage integration test must reject anonymous Auth even with a valid reservation');
assert.match(listingMediaDeliveryShared, /export function isPermanentAuthUser/i, 'Media endpoints must share a fail-closed permanent-account check');
assert.match(listingMediaDeliveryTest, /accepts only verified permanent Auth users/i, 'Media helper tests must reject anonymous Auth users');
assert.match(listingMediaClient, /function requirePermanentUser/i, 'Listing media client must share a permanent-account guard');
assert.match(listingMediaClient, /user[.]is_anonymous !== false/i, 'Listing media client must reject anonymous Auth users');
assert.match(listingMediaClientTest, /rejects anonymous Auth user before reservation/i, 'Listing media client tests must reject anonymous Auth users');
assert.match(listingMediaClientTest, /rejects anonymous Auth user before reading or deleting draft media/i, 'Listing media client tests must reject anonymous Auth for progress and deletion');
assert.match(listingDraftClient, /userData[.]user[.]is_anonymous !== false/i, 'Listing draft client must reject anonymous Auth users');
assert.match(listingDraftClientTest, /rejects anonymous Auth user before the listing draft RPC/i, 'Listing draft client tests must reject anonymous Auth users');
for (const [label, edge] of [['reservation', listingMediaReserveEdge], ['finalization', listingMediaFinalizeEdge], ['deletion', listingMediaDeleteEdge]]) {
  assert.match(edge, /isPermanentAuthUser\(user\)/, `${label} endpoint must reject anonymous Auth users`);
}
assert.match(listingImageSanitizer, /ImageMagick[.]readCollection/i, 'Listing images must be fully decoded server-side');
assert.match(listingImageSanitizer, /image[.]strip\(\)/i, 'Listing image sanitizer must remove metadata profiles');
assert.match(listingImageSanitizer, /MAX_SANITIZER_DECODED_PIXELS/i, 'Listing image sanitizer must enforce decoded-pixel limits');
assert.match(listingImageSanitizerTest, /removes a real GPS IFD/i, 'Production sanitizer tests must prove EXIF/GPS removal');
assert.match(listingMediaFinalizeEdge, /sanitizeListingImage\(bytes\)/i, 'Listing media must be sanitized before finalization');
assert.match(listingMediaFinalizeEdge, /video_processing_unavailable/i, 'Unprocessed video must fail closed instead of being published');
assert.doesNotMatch(listingMediaFinalizeEdge, /inspectObjectHeader/i, 'A 16-byte header check must not be treated as media sanitization');
