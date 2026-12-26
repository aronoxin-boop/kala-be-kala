-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Canonical media metadata for public.listings (UUID identity).
-- This is the replacement foundation for the legacy ad_media drafts.
-- Requires phase1_core_schema.sql. Does not create a Storage bucket or deploy functions.
-- Legacy public.ads/ad_contacts and their historical rows are deliberately untouched.

begin;

do $$
begin
  if to_regclass('public.listings') is null then
    raise exception 'Apply the phase-one listings schema in an isolated database first';
  end if;
  if to_regclass('public.listing_media') is not null then
    raise exception 'public.listing_media already exists; inspect before proceeding';
  end if;
end
$$;

create table public.listing_media (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in
    ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
  byte_size bigint not null check (byte_size between 1 and 52428800),
  sort_order smallint not null default 0 check (sort_order between 0 and 7),
  deletion_state text not null default 'ready'
    check (deletion_state in ('ready','deleting')),
  created_at timestamptz not null default pg_catalog.now(),
  constraint listing_media_path_shape check (
    case
      when pg_catalog.array_length(pg_catalog.string_to_array(storage_path, '/'), 1) = 3
       and pg_catalog.split_part(storage_path, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       and pg_catalog.split_part(storage_path, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       and pg_catalog.split_part(storage_path, '/', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
      then true
      else false
    end
  )
);

create index listing_media_listing_sort_idx
  on public.listing_media(listing_id, sort_order, created_at);

alter table public.listing_media enable row level security;
revoke all privileges on table public.listing_media from public, anon, authenticated;
grant select (id, listing_id, mime_type, byte_size, sort_order, created_at)
  on public.listing_media to anon, authenticated;
grant select, insert, update, delete on public.listing_media to service_role;
grant select, update on public.listings to service_role;
grant usage on schema kala_private to service_role;

create policy listing_media_public_read_published on public.listing_media
for select to anon, authenticated
using (deletion_state = 'ready' and exists (
  select 1 from public.listings l
  where l.id = listing_id and l.status = 'active'
    and l.deleted_at is null
    and (l.expires_at is null or l.expires_at > pg_catalog.now())
));

create policy listing_media_owner_read on public.listing_media
for select to authenticated
using (
  (select auth.jwt() ->> 'is_anonymous') = 'false'
  and exists (
    select 1 from public.listings l
    where l.id = listing_id and l.owner_id = (select auth.uid())
  )
);

-- Defense in depth: only the trusted server may insert metadata, and the
-- metadata must point to the owner/listing UUID path for an unpublished listing.
create or replace function kala_private.enforce_listing_media_insert()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $trigger$
declare
  v_owner uuid;
  v_status text;
  v_extension text;
begin
  select l.owner_id, l.status into v_owner, v_status
  from public.listings l
  where l.id = new.listing_id
  for update;

  if not found or v_status <> 'draft' then
    raise exception 'Listing is unavailable for media upload'
      using errcode = '42501';
  end if;

  v_extension := case new.mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'video/mp4' then 'mp4'
    when 'video/webm' then 'webm'
    else null
  end;

  if v_extension is null or new.storage_path !~* (
    '^' || v_owner::text || '/' || new.listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$'
  ) then
    raise exception 'Media path does not match listing owner, listing ID or MIME type'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.listing_id::text, 0)
  );

  if (select count(*) from public.listing_media m
      where m.listing_id = new.listing_id) >= 8 then
    raise exception 'A listing may contain at most 8 media files'
      using errcode = 'check_violation';
  end if;

  return new;
end
$trigger$;

revoke all on function kala_private.enforce_listing_media_insert()
  from public, anon, authenticated;
grant execute on function kala_private.enforce_listing_media_insert() to service_role;
create trigger listing_media_validate_before_insert
before insert on public.listing_media
for each row execute function kala_private.enforce_listing_media_insert();

commit;

-- Required before any app wiring:
-- 1. Add UUID listing_id RPCs for reserve/finalize/delete/delivery/cleanup.
-- 2. Add private Storage policies and signed-URL delivery for owner/listing UUID paths.
-- 3. Add two-user RLS, path/MIME, 8-file concurrency, deletion and orphan integration tests.
-- 4. Update Edge Functions and frontend service contracts as one coordinated change.
