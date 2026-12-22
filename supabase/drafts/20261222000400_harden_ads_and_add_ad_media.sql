-- DRAFT ONLY. NOT EXECUTED on live Supabase.
-- Targets the current public.ads schema (bigint id), not proposed public.listings.
-- Requires isolated/local testing with two real Auth users before deployment.

begin;

do $$
begin
  if to_regclass('public.ads') is null
     or to_regclass('public.ad_contacts') is null then
    raise exception 'Expected current ads/ad_contacts tables were not found';
  end if;
  if not exists (select 1 from pg_class where oid='public.ads'::regclass and relrowsecurity) then
    raise exception 'RLS must remain enabled on public.ads';
  end if;
  if to_regclass('public.ad_media') is not null then
    raise exception 'public.ad_media already exists; inspect before proceeding';
  end if;
  if not exists (select 1 from pg_policy where polrelid='public.ads'::regclass and polname='ads_owner_can_insert')
     or not exists (select 1 from pg_policy where polrelid='public.ads'::regclass and polname='ads_owner_can_update') then
    raise exception 'Expected existing ads owner policies not found';
  end if;
end
$$;

-- Existing rows are not changed. New ads default to unpublished draft.
alter table public.ads alter column status set default 'draft';

drop policy ads_owner_can_insert on public.ads;
create policy ads_owner_can_insert on public.ads
for insert to authenticated
with check (owner_id = (select auth.uid()) and status = 'draft');

drop policy ads_owner_can_update on public.ads;
create policy ads_owner_can_update on public.ads
for update to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

-- Remove BOTH table-level and legacy column-level ACLs. A table-level
-- REVOKE alone does not clear old per-column grants (notably status UPDATE).
revoke all privileges on table public.ads from public, anon, authenticated;
revoke all privileges (id, title, description, category, city, province,
  offered_item, wanted_items, cash_difference, status, created_at, updated_at,
  owner_id)
  on table public.ads from public, anon, authenticated;

-- Public columns only; do not expose owner_id to anonymous callers.
grant select (id, title, description, category, city, province, offered_item,
              wanted_items, cash_difference, status, created_at, updated_at)
  on public.ads to anon, authenticated;
-- Owner UUID is available only to signed-in clients that need owner-scoped UI.
grant select (owner_id) on public.ads to authenticated;
grant insert (title, description, category, city, province, offered_item,
              wanted_items, cash_difference, status, owner_id)
  on public.ads to authenticated;
grant update (title, description, category, city, province, offered_item,
              wanted_items, cash_difference)
  on public.ads to authenticated;
grant delete on table public.ads to authenticated;

-- Contact data stays authenticated-only; remove inherited/legacy column grants too.
revoke all privileges on table public.ad_contacts from public, anon, authenticated;
revoke all privileges (ad_id, phone, created_at, updated_at)
  on table public.ad_contacts from public, anon, authenticated;
grant select, insert, update, delete on table public.ad_contacts to authenticated;

revoke all privileges on sequence public.ads_id_seq from anon, authenticated;
grant usage on sequence public.ads_id_seq to authenticated;

do $$
begin
  if to_regclass('public.ad_contacts_ad_id_seq') is not null then
    revoke all privileges on sequence public.ad_contacts_ad_id_seq from anon, authenticated;
  end if;
end
$$;

create table public.ad_media (
  id uuid primary key default gen_random_uuid(),
  ad_id bigint not null references public.ads(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in
    ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
  byte_size bigint not null check (byte_size between 1 and 52428800),
  sort_order smallint not null default 0 check (sort_order between 0 and 7),
  created_at timestamptz not null default now(),
  constraint ad_media_path_shape check (
    case
      when pg_catalog.array_length(pg_catalog.string_to_array(storage_path, '/'), 1) = 3
       and pg_catalog.length(pg_catalog.split_part(storage_path, '/', 1)) = 36
       and pg_catalog.split_part(storage_path, '/', 1) ~* '^[0-9a-f-]+$'
       and pg_catalog.split_part(storage_path, '/', 2) ~ '^[1-9][0-9]*$'
       and pg_catalog.split_part(storage_path, '/', 3) ~* '^[0-9a-f-]{36}[.](jpg|jpeg|png|webp|mp4|webm)$'
      then
        pg_catalog.split_part(storage_path, '/', 1)::uuid::text =
          pg_catalog.lower(pg_catalog.split_part(storage_path, '/', 1))
        and pg_catalog.split_part(
          pg_catalog.split_part(storage_path, '/', 3), '.', 1
        )::uuid::text = pg_catalog.lower(
          pg_catalog.split_part(pg_catalog.split_part(storage_path, '/', 3), '.', 1)
        )
      else false
    end

  )
);

create index ad_media_ad_sort_idx on public.ad_media(ad_id, sort_order, created_at);
alter table public.ad_media enable row level security;
revoke all privileges on table public.ad_media from public, anon, authenticated;
-- Client roles receive only display metadata. Never expose storage_path:
-- it contains the owner's UUID and internal object location.
grant select (id, ad_id, mime_type, byte_size, sort_order, created_at)
  on public.ad_media to anon, authenticated;
-- Metadata rows are inserted only by the trusted server-side finalize function
-- after it verifies the uploaded object's bytes and ownership. No client INSERT.
grant select, insert, update, delete on public.ad_media to service_role;
-- Client metadata deletion is intentionally denied; use the trusted delete Edge Function.

create policy ad_media_public_read_published on public.ad_media
for select to anon, authenticated
using (exists (select 1 from public.ads a where a.id=ad_id and a.status='active'));

create policy ad_media_owner_read on public.ad_media
for select to authenticated
using (exists (select 1 from public.ads a
  where a.id=ad_id and a.owner_id=(select auth.uid())));

-- No client INSERT policy: a trusted server-side finalize function creates
-- metadata only after validating the actual object content.

create schema if not exists kala_private;
revoke all on schema kala_private from public, anon, authenticated;

create or replace function kala_private.enforce_ad_media_limit()
returns trigger language plpgsql security invoker
set search_path = pg_catalog
as $fn$
declare
  v_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.ad_id::text, 0)
  );
  select count(*)::integer into v_count
  from public.ad_media m where m.ad_id = new.ad_id;
  if v_count >= 8 then
    raise exception 'An ad may contain at most 8 media files'
      using errcode = 'check_violation';
  end if;
  return new;
end
$fn$;

revoke all on function kala_private.enforce_ad_media_limit() from public, anon, authenticated;
create trigger ad_media_limit_before_insert
before insert on public.ad_media
for each row execute function kala_private.enforce_ad_media_limit();

commit;

-- ISOLATED TESTS REQUIRED:
-- anon cannot mutate ads or read contacts.
-- A cannot insert an active ad or update status/owner_id.
-- A can insert a draft; B cannot read/update/delete A's rows.
-- Media requires own draft ad; invalid MIME/size/path fails.
-- Concurrent inserts cannot exceed eight rows per ad.
-- This does not create a Storage bucket or a trusted publication workflow.
