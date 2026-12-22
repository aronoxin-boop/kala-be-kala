-- DRAFT ONLY — not applied to the connected Supabase project.
-- Based on the live ACL snapshot checked on 2026-12-22.
-- This baseline intentionally keeps ads read-only. The later, separately
-- reviewed 004 draft adds owner-scoped draft writes with column-level limits.
-- No RLS policy, row, Auth setting, Storage object, or production setting changes.

begin;

-- Important: table-level REVOKE does NOT remove column-level grants.
-- Revoke both layers so legacy per-column INSERT/UPDATE grants cannot survive.
revoke all privileges on table public.ads from public, anon, authenticated;
revoke all privileges (id, title, description, category, city, province,
  offered_item, wanted_items, cash_difference, status, created_at, updated_at,
  owner_id)
  on table public.ads from public, anon, authenticated;

-- Public listing fields only; owner_id is private to authenticated users.
grant select (id, title, description, category, city, province, offered_item,
  wanted_items, cash_difference, status, created_at)
  on table public.ads to anon, authenticated;
grant select (owner_id) on table public.ads to authenticated;

-- Contact details are never public. Existing RLS owner policies still apply.
revoke all privileges on table public.ad_contacts from public, anon, authenticated;
revoke all privileges (ad_id, phone, created_at, updated_at)
  on table public.ad_contacts from public, anon, authenticated;
grant select, insert, update, delete on table public.ad_contacts to authenticated;

-- The identity sequence is needed only for authenticated draft inserts.
revoke all privileges on sequence public.ads_id_seq from public, anon, authenticated;
grant usage on sequence public.ads_id_seq to authenticated;

-- ad_contacts.ad_id is simultaneously PK/FK to ads.id. Its independent identity
-- is a defect. Revoke its sequence access if it still exists; migration 003
-- removes it. This remains safe regardless of migration order.
do $$
begin
  if to_regclass('public.ad_contacts_ad_id_seq') is not null then
    revoke all privileges on sequence public.ad_contacts_ad_id_seq from public, anon, authenticated;
  end if;
end
$$;

commit;

-- POST-DEPLOY VERIFICATION (administrative SQL connection):
-- SELECT has_column_privilege('anon','public.ads','status','UPDATE') = false;
-- SELECT has_column_privilege('authenticated','public.ads','status','UPDATE') = false;
-- SELECT has_column_privilege('anon','public.ads','owner_id','SELECT') = false;
-- SELECT has_column_privilege('authenticated','public.ads','owner_id','SELECT') = true;
-- SELECT has_table_privilege('anon','public.ad_contacts','SELECT') = false;
-- Also verify anonymous reads return only active ads and private contacts are
-- inaccessible through the Data API. Migration 004 later adds only safe draft writes.
