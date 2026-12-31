-- DRAFT ONLY — not applied to the connected Supabase project.
-- UUID-based upload reservations and atomic media finalization for public.listings.
-- Requires phase1_core_schema.sql and 20261223000100_create_listing_media.sql.
-- Legacy ad_media RPCs/tables remain untouched for historical compatibility.

begin;

create table kala_private.listing_media_upload_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in
    ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
  expected_byte_size bigint not null check (expected_byte_size between 1 and 52428800),
  state text not null default 'reserved'
    check (state in ('reserved','consumed','expired')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint listing_media_reservation_expiry check (expires_at > created_at),
  constraint listing_media_reservation_consumed_state check (
    (state = 'consumed' and consumed_at is not null)
    or (state <> 'consumed' and consumed_at is null)
  ),
  constraint listing_media_reservation_path_shape check (
    storage_path ~* (
      '^' || owner_id::text || '/' || listing_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
    )
  )
);

create index listing_media_reservations_active_listing_idx
  on kala_private.listing_media_upload_reservations(listing_id, expires_at)
  where state = 'reserved';
create index listing_media_reservations_active_owner_idx
  on kala_private.listing_media_upload_reservations(owner_id, expires_at)
  where state = 'reserved';

revoke all on kala_private.listing_media_upload_reservations from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant select, insert, update, delete
  on kala_private.listing_media_upload_reservations to service_role;
grant select, update on public.listings to service_role;
grant select, insert, update, delete on public.listing_media to service_role;
grant select on storage.objects to service_role;

create or replace function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_expected_byte_size bigint
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $reserve$
declare
  v_existing kala_private.listing_media_upload_reservations%rowtype;
  v_reservation_id uuid;
  v_count integer;
  v_bytes bigint;
  v_extension text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_mime_type is null or p_expected_byte_size is null then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;
  if p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Media size is outside the allowed range' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'video/mp4' then 'mp4'
    when 'video/webm' then 'webm'
    else null
  end;
  if v_extension is null or p_storage_path !~* (
    '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$'
  ) then
    raise exception 'Invalid media reservation path or MIME type' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id and l.status = 'draft'
    and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media upload' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('listing-media-reservation:' || p_owner_id::text, 0)
  );

  select r.* into v_existing
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path
  for update;
  if found then
    if v_existing.owner_id = p_owner_id and v_existing.listing_id = p_listing_id
       and v_existing.mime_type = p_mime_type
       and v_existing.expected_byte_size = p_expected_byte_size
       and v_existing.state = 'reserved'
       and v_existing.expires_at > clock_timestamp() then
      return v_existing.id;
    end if;
    raise exception 'Media path already has a different or inactive reservation'
      using errcode = '23505';
  end if;

  select count(*)::integer into v_count
  from kala_private.listing_media_upload_reservations r
  where r.owner_id = p_owner_id and r.state = 'reserved'
    and r.expires_at > clock_timestamp();
  if v_count >= 8 then
    raise exception 'Too many concurrent media reservations' using errcode = 'check_violation';
  end if;

  select
    (select count(*)::integer from public.listing_media m
      where m.listing_id = p_listing_id and m.deletion_state = 'ready')
    + (select count(*)::integer from kala_private.listing_media_upload_reservations r
      where r.listing_id = p_listing_id and r.state = 'reserved'
        and r.expires_at > clock_timestamp()),
    (select coalesce(sum(m.byte_size), 0)::bigint from public.listing_media m
      where m.listing_id = p_listing_id and m.deletion_state = 'ready')
    + (select coalesce(sum(r.expected_byte_size), 0)::bigint
      from kala_private.listing_media_upload_reservations r
      where r.listing_id = p_listing_id and r.state = 'reserved'
        and r.expires_at > clock_timestamp())
  into v_count, v_bytes;

  if v_count >= 8 then
    raise exception 'Listing media file limit reached' using errcode = 'check_violation';
  end if;
  if v_bytes + p_expected_byte_size > 125829120 then
    raise exception 'Listing media byte budget exceeded' using errcode = 'check_violation';
  end if;

  insert into kala_private.listing_media_upload_reservations(
    owner_id, listing_id, storage_path, mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_mime_type, p_expected_byte_size,
    clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint)
  to service_role;

create or replace function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_listing_owner uuid;
  v_listing_status text;
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_mime_type is null or p_source_byte_size is null
     or p_byte_size is null or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800 then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  select l.owner_id, l.status into v_listing_owner, v_listing_status
  from public.listings l where l.id = p_listing_id for update;
  if not found or v_listing_owner is distinct from p_owner_id
     or v_listing_status is distinct from 'draft' then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed')
     or (v_reservation.state = 'reserved' and v_reservation.expires_at <= clock_timestamp()) then
    raise exception 'Matching active media reservation is unavailable' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Uploaded media object is unavailable' using errcode = '42501';
  end if;

  select m.* into v_existing from public.listing_media m
  where m.storage_path = p_storage_path;
  if found then
    if v_existing.listing_id = p_listing_id and v_existing.mime_type = p_mime_type
       and v_existing.byte_size = p_byte_size and v_existing.sort_order = p_sort_order then
      if v_reservation.state = 'reserved' then
        update kala_private.listing_media_upload_reservations
        set state = 'consumed', consumed_at = clock_timestamp()
        where id = v_reservation.id;
      end if;
      return v_existing.id;
    end if;
    raise exception 'Media path is already linked with different metadata' using errcode = '23505';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order
  ) values (
    p_listing_id, p_storage_path, p_mime_type, p_byte_size, p_sort_order
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set state = 'consumed', consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint)
  to service_role;

commit;
