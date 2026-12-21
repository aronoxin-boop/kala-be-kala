-- DRAFT ONLY — not applied to the connected Supabase project.
-- Based on the live ACL snapshot checked on 2026-12-22.
-- Scope: current public.ads, public.ad_contacts and public.ads_id_seq only.
-- Does not change RLS policies, rows, ownership, schema grants, default privileges,
-- service_role grants, Storage, Auth settings, or Supabase-managed roles.

begin;

-- Public visitors may read listings only. RLS continues to restrict rows to active ads.
revoke all privileges on table public.ads from anon;
grant select on table public.ads to anon;

-- Authenticated users get only row-operation privileges; existing RLS policies
-- must continue to enforce owner_id = auth.uid() for writes and owner-only reads.
revoke all privileges on table public.ads from authenticated;
grant select, insert, update, delete on table public.ads to authenticated;

-- Contact details must never be readable or writable by anonymous clients.
revoke all privileges on table public.ad_contacts from anon;

-- Contact operations remain owner-scoped by the existing ad_contacts RLS policies.
revoke all privileges on table public.ad_contacts from authenticated;
grant select, insert, update, delete on table public.ad_contacts to authenticated;

-- The identity sequence is needed for authenticated inserts, not anonymous clients.
revoke all privileges on sequence public.ads_id_seq from anon;
revoke all privileges on sequence public.ads_id_seq from authenticated;
grant usage on sequence public.ads_id_seq to authenticated;

commit;

-- POST-DEPLOY VERIFICATION (run separately as an administrative SQL connection):
-- select
--   has_table_privilege('anon','public.ads','SELECT') as anon_read_ads,
--   has_table_privilege('anon','public.ads','INSERT') as anon_insert_ads,
--   has_table_privilege('anon','public.ads','UPDATE') as anon_update_ads,
--   has_table_privilege('anon','public.ads','DELETE') as anon_delete_ads,
--   has_table_privilege('anon','public.ads','TRUNCATE') as anon_truncate_ads,
--   has_table_privilege('anon','public.ad_contacts','SELECT') as anon_read_contacts,
--   has_table_privilege('authenticated','public.ads','INSERT') as auth_insert_ads,
--   has_table_privilege('authenticated','public.ads','TRUNCATE') as auth_truncate_ads,
--   has_table_privilege('authenticated','public.ad_contacts','SELECT') as auth_read_contacts;
-- Expected: true, false, false, false, false, false, true, false, true.
-- Also verify anon can read only active ads through the API, cannot mutate ads,
-- and two authenticated test users cannot read/update/delete each other's records.

-- ROLLBACK TO THE ACL SNAPSHOT RECORDED BEFORE THIS DRAFT (only if this exact
-- draft is deployed and rollback is necessary). This restores the previously
-- observed explicit grants, including the excessive client privileges:
-- begin;
-- revoke all privileges on table public.ads from anon;
-- grant select, insert, update, delete, truncate, references, trigger, maintain
--   on table public.ads to anon;
-- revoke all privileges on table public.ads from authenticated;
-- grant select, insert, update, delete, truncate, references, trigger, maintain
--   on table public.ads to authenticated;
-- revoke all privileges on table public.ad_contacts from anon;
-- grant truncate, references, trigger, maintain on table public.ad_contacts to anon;
-- revoke all privileges on table public.ad_contacts from authenticated;
-- grant select, insert, update, delete, truncate, references, trigger, maintain
--   on table public.ad_contacts to authenticated;
-- grant select, update, usage on sequence public.ads_id_seq to anon, authenticated;
-- commit;
