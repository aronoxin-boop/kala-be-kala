-- DRAFT ONLY — NOT APPLIED TO THE CONNECTED SUPABASE PROJECT.
-- Phase 1 core schema for Kala be Kala.
-- Scope: profiles, categories, listings, listing_wants, listing_cash_terms.
-- Intentionally leaves legacy public.ads and public.ad_contacts untouched.
-- Review in an isolated Supabase branch/local stack before any production execution.
--
-- Security design:
--   * RLS enabled on every new public table.
--   * Public can read public profile fields, categories, and ACTIVE listings only.
--   * Authenticated owners can read their own non-public listings.
--   * Listing status and ownership cannot be updated through client column grants.
--   * Categories are seeded but not client-writable.
--   * No Storage buckets, Auth settings, or existing grants are changed here.
--
-- Rollback (only after confirming no dependent objects/data):
--   DROP TABLE IF EXISTS public.listing_cash_terms;
--   DROP TABLE IF EXISTS public.listing_wants;
--   DROP TABLE IF EXISTS public.listings;
--   DROP TABLE IF EXISTS public.categories;
--   DROP TABLE IF EXISTS public.profiles;
--   DROP FUNCTION IF EXISTS kala_private.touch_updated_at();
--   DROP SCHEMA IF EXISTS kala_private;
--   This draft does not install its own migration-history entry.

begin;

create schema if not exists kala_private;
revoke all on schema kala_private from public, anon, authenticated;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 60),
  avatar_path text,
  bio text check (bio is null or char_length(bio) <= 500),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.categories (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_fa text not null check (char_length(btrim(name_fa)) between 2 and 80),
  parent_id bigint references public.categories(id) on delete restrict,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  category_id bigint not null references public.categories(id) on delete restrict,
  category_attributes jsonb not null default '{}'::jsonb
    check (pg_catalog.jsonb_typeof(category_attributes) = 'object'),
  title text not null check (char_length(btrim(title)) between 5 and 100),
  offered_item text not null check (char_length(btrim(offered_item)) between 2 and 160),
  description text not null check (char_length(description) <= 3000),
  province_name text not null check (char_length(btrim(province_name)) between 2 and 60),
  city_name text not null check (char_length(btrim(city_name)) between 2 and 60),
  status text not null default 'draft'
    check (status in ('draft','pending_review','active','paused','reserved','completed','rejected','archived')),
  published_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  deleted_at timestamptz,
  constraint listings_active_requires_published_at
    check (status <> 'active' or published_at is not null)
);

create table if not exists public.listing_wants (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  category_id bigint references public.categories(id) on delete restrict,
  want_type text not null check (want_type in ('category','specific_item','flexible')),
  description text not null check (char_length(btrim(description)) between 2 and 500),
  priority smallint not null default 0 check (priority between 0 and 100),
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.listing_cash_terms (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  direction text not null default 'none'
    check (direction in ('none','owner_pays','owner_receives')),
  amount_minor bigint,
  currency_code text not null default 'IRR' check (currency_code = 'IRR'),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint listing_cash_terms_amount_check check (
    (direction = 'none' and (amount_minor is null or amount_minor = 0))
    or
    (direction <> 'none' and amount_minor > 0)
  )
);

create index if not exists listings_public_feed_idx
  on public.listings (published_at desc, id desc)
  where status = 'active' and deleted_at is null;
create index if not exists listings_category_feed_idx
  on public.listings (category_id, published_at desc, id desc)
  where status = 'active' and deleted_at is null;
create index if not exists listings_location_feed_idx
  on public.listings (province_name, city_name, published_at desc)
  where status = 'active' and deleted_at is null;
create index if not exists listings_owner_created_idx
  on public.listings (owner_id, created_at desc);
create index if not exists listing_wants_listing_idx
  on public.listing_wants (listing_id, priority desc);
create index if not exists listing_wants_category_idx
  on public.listing_wants (category_id)
  where category_id is not null;

create or replace function kala_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;
revoke all on function kala_private.touch_updated_at() from public, anon, authenticated;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
before update on public.profiles
for each row execute function kala_private.touch_updated_at();

drop trigger if exists listings_touch_updated_at on public.listings;
create trigger listings_touch_updated_at
before update on public.listings
for each row execute function kala_private.touch_updated_at();

drop trigger if exists listing_cash_terms_touch_updated_at on public.listing_cash_terms;
create trigger listing_cash_terms_touch_updated_at
before update on public.listing_cash_terms
for each row execute function kala_private.touch_updated_at();

-- Seed stable category slugs; names can be edited without changing IDs.
insert into public.categories (slug, name_fa, sort_order) values
  ('real-estate', 'ملک و زمین', 10),
  ('vehicles', 'خودرو و وسایل نقلیه', 20),
  ('digital', 'موبایل و کالای دیجیتال', 30),
  ('home-appliances', 'لوازم منزل', 40),
  ('agriculture-industry', 'کشاورزی و صنعتی', 50),
  ('business', 'مغازه و کسب‌وکار', 60),
  ('services', 'خدمات', 70),
  ('other', 'سایر', 80)
on conflict (slug) do update
set name_fa = excluded.name_fa, sort_order = excluded.sort_order;

-- Explicit least-privilege grants for these new tables only.
revoke all on table public.profiles, public.categories, public.listings,
  public.listing_wants, public.listing_cash_terms from public, anon, authenticated;

-- Use column-level SELECT grants rather than table-level SELECT.
-- This prevents accidental exposure if private/internal columns are added later.
grant select (display_name, avatar_path, bio)
  on public.profiles to anon, authenticated;
grant insert (id, display_name, avatar_path, bio)
  on public.profiles to authenticated;
grant update (display_name, avatar_path, bio)
  on public.profiles to authenticated;

grant select (id, slug, name_fa, parent_id, is_active, sort_order)
  on public.categories to anon, authenticated;

grant select (id, category_id, title, offered_item, description, province_name, city_name,
              status, published_at, expires_at, created_at, updated_at, deleted_at)
  on public.listings to anon, authenticated;
grant select (category_attributes) on public.listings to anon, authenticated;
grant select (category_attributes_version) on public.listings to anon, authenticated;
-- RLS policies on child tables query these columns in public.listings.
-- owner_id is available only to authenticated callers; deleted_at is needed
-- by the public visibility predicate. RLS still filters which rows are visible.
grant select (owner_id) on public.listings to authenticated;
grant insert (owner_id, category_id, title, description, province_name, city_name, status)
  on public.listings to authenticated;
grant update (category_id, title, description, province_name, city_name, expires_at)
  on public.listings to authenticated;

grant select (id, listing_id, category_id, want_type, description, priority, created_at)
  on public.listing_wants to anon, authenticated;
grant insert (listing_id, category_id, want_type, description, priority)
  on public.listing_wants to authenticated;
grant update (category_id, want_type, description, priority)
  on public.listing_wants to authenticated;
grant delete on table public.listing_wants to authenticated;

grant select (listing_id, direction, amount_minor, currency_code, updated_at)
  on public.listing_cash_terms to anon, authenticated;
grant insert (listing_id, direction, amount_minor, currency_code)
  on public.listing_cash_terms to authenticated;
grant update (direction, amount_minor, currency_code)
  on public.listing_cash_terms to authenticated;
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.listings enable row level security;
alter table public.listing_wants enable row level security;
alter table public.listing_cash_terms enable row level security;

create policy profiles_public_read
  on public.profiles for select to anon, authenticated
  using (true);
create policy profiles_owner_insert
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);
create policy profiles_owner_update
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy categories_public_read
  on public.categories for select to anon, authenticated
  using (is_active);

create policy listings_public_active_read
  on public.listings for select to anon, authenticated
  using (status = 'active' and deleted_at is null
    and (expires_at is null or expires_at > pg_catalog.now()));
create policy listings_owner_read
  on public.listings for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy listings_owner_insert_unpublished
  on public.listings for insert to authenticated
  with check ((select auth.uid()) = owner_id
    and status in ('draft','pending_review')
    and published_at is null and deleted_at is null);
create policy listings_owner_update
  on public.listings for update to authenticated
  using ((select auth.uid()) = owner_id and deleted_at is null)
  with check ((select auth.uid()) = owner_id and deleted_at is null);

create policy listing_wants_public_read
  on public.listing_wants for select to anon, authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.status = 'active'
      and l.deleted_at is null
      and (l.expires_at is null or l.expires_at > pg_catalog.now())
  ));
create policy listing_wants_owner_read
  on public.listing_wants for select to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
  ));
create policy listing_wants_owner_insert
  on public.listing_wants for insert to authenticated
  with check (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ));
create policy listing_wants_owner_update
  on public.listing_wants for update to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ))
  with check (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ));
create policy listing_wants_owner_delete
  on public.listing_wants for delete to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ));

create policy listing_cash_terms_public_read
  on public.listing_cash_terms for select to anon, authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.status = 'active'
      and l.deleted_at is null
      and (l.expires_at is null or l.expires_at > pg_catalog.now())
  ));
create policy listing_cash_terms_owner_read
  on public.listing_cash_terms for select to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
  ));
create policy listing_cash_terms_owner_insert
  on public.listing_cash_terms for insert to authenticated
  with check (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ));
create policy listing_cash_terms_owner_update
  on public.listing_cash_terms for update to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ))
  with check (exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
      and l.deleted_at is null
  ));

commit;
