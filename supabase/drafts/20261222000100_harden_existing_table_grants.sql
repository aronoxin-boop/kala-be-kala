-- DRAFT ONLY — not applied to the connected Supabase project.
-- Review against the live ACL snapshot before moving this into the active migration chain.
-- Scope: current public.ads and public.ad_contacts only. Does not alter RLS policies,
-- data, owners, service_role grants, schema grants, or default privileges.

begin;

-- Keep the public listing read path, but remove client-side DDL-like privileges.
revoke all privileges on table public.ads from anon;
grant select on table public.ads to anon;

-- Authenticated users retain row-level CRUD, constrained by the existing RLS policies.
revoke all privileges on table public.ads from authenticated;
grant select, insert, update, delete on table public.ads to authenticated;

-- Contact details are private: no anonymous SQL privileges.
revoke all privileges on table public.ad_contacts from anon;

-- Authenticated users retain CRUD, constrained by owner-only RLS policies.
revoke all privileges on table public.ad_contacts from authenticated;
grant select, insert, update, delete on table public.ad_contacts to authenticated;

-- ads.id is identity-backed. The authenticated insert path needs sequence usage;
-- anonymous clients do not insert ads and should not receive sequence privileges.
revoke all privileges on sequence public.ads_id_seq from anon;
revoke all privileges on sequence public.ads_id_seq from authenticated;
grant usage on sequence public.ads_id_seq to authenticated;

commit;

-- POST-DEPLOY VERIFICATION (run separately, with an admin SQL connection):
-- select has_table_privilege('anon','public.ads','SELECT') as anon_can_read_ads,
--        has_table_privilege('anon','public.ads','TRUNCATE') as anon_can_truncate_ads,
--        has_table_privilege('anon','public.ad_contacts','SELECT') as anon_can_read_contacts,
--        has_table_privilege('authenticated','public.ads','INSERT') as auth_can_insert_ads,
--        has_table_privilege('authenticated','public.ads','TRUNCATE') as auth_can_truncate_ads,
--        has_table_privilege('authenticated','public.ad_contacts','SELECT') as auth_can_read_own_contacts;
--
-- Expected: true, false, false, true, false, true.
-- Also test RLS with anon + two separate authenticated users before production release.

-- ROLLBACK (if this draft is deployed and rollback is required):
-- begin;
-- revoke all privileges on table public.ads from anon;
-- grant select, truncate, references, trigger, maintain on table public.ads to anon;
-- revoke all privileges on table public.ads from authenticated;
-- grant select, insert, update, delete, truncate, references, trigger, maintain
--   on table public.ads to authenticated;
-- revoke all privileges on table public.ad_contacts from anon;
-- grant truncate, references, trigger, maintain on table public.ad_contacts to anon;
-- revoke all privileges on table public.ad_contacts from authenticated;
-- grant select, insert, update, delete, truncate, references, trigger, maintain
--   on table public.ad_contacts to authenticated;
-- grant usage on sequence public.ads_id_seq to anon, authenticated;
-- commit;
