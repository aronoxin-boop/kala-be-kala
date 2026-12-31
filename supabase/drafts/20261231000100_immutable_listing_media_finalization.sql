-- DRAFT ONLY — do not apply to either connected Supabase project.
-- Immutable source/derivative paths and retry-safe image finalization.
-- Requires 20261223000100_create_listing_media.sql and
-- 20261223000200_listing_media_reservations_and_finalization.sql.

begin;

alter table kala_private.listing_media_upload_reservations
  add column processed_storage_path text,
  add column processed_mime_type text,
  add column processed_byte_size bigint,
  add column processed_sha256 text,
  add constraint listing_media_processed_path_unique unique (processed_storage_path),
  add constraint listing_media_processed_path_shape check (
    processed_storage_path is null or (
      processed_storage_path <> storage_path
      and processed_storage_path ~* (
        '^' || owner_id::text || '/' || listing_id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp)$'
      )
    )
  ),
  add constraint listing_media_processed_manifest_consistency check (
    (processed_storage_path is null and processed_mime_type is null
      and processed_byte_size is null and processed_sha256 is null)
    or
    (processed_storage_path is not null
      and processed_mime_type is null
      and processed_byte_size is null
      and processed_sha256 is null)
    or
    (processed_storage_path is not null
      and processed_mime_type is not null
      and processed_mime_type = mime_type
      and processed_byte_size is not null
      and processed_byte_size between 1 and 52428800
      and processed_sha256 is not null
      and processed_sha256 ~ '^[0-9a-f]{64}

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text,
  finalized_sort_order smallint,
  content_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256,
         m.sort_order, m.content_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text,
  finalized_sort_order smallint,
  content_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256,
         m.sort_order, m.content_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text,
  finalized_sort_order smallint,
  content_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256,
         m.sort_order, m.content_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text,
  finalized_sort_order smallint,
  content_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256,
         m.sort_order, m.content_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
)
  );

alter table public.listing_media
  add column reservation_id uuid unique
    references kala_private.listing_media_upload_reservations(id) on delete restrict,
  add column content_sha256 text,
  add constraint listing_media_content_sha256_shape check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  );

-- Replace the original reservation RPC with one that binds both immutable paths.
drop function public.reserve_listing_media_upload(uuid, uuid, text, text, bigint);

create function public.reserve_listing_media_upload(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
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
  v_path_pattern text;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg|jpeg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    else null
  end;
  if v_extension is null then
    raise exception 'Only raster images are supported by this finalizer' using errcode = '22023';
  end if;
  v_path_pattern := '^' || p_owner_id::text || '/' || p_listing_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](' ||
    v_extension || ')$';
  if p_storage_path !~* v_path_pattern
     or p_processed_storage_path !~* v_path_pattern
     or p_storage_path = p_processed_storage_path then
    raise exception 'Invalid source or processed media path' using errcode = '22023';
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
       and v_existing.processed_storage_path = p_processed_storage_path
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
    owner_id, listing_id, storage_path, processed_storage_path,
    mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_listing_id, p_storage_path, p_processed_storage_path,
    p_mime_type, p_expected_byte_size, clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;
  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload(uuid, uuid, text, text, text, bigint)
  to service_role;

create or replace function public.get_listing_media_upload_reservation(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text
)
returns table(
  reservation_id uuid,
  processed_storage_path text,
  mime_type text,
  expected_byte_size bigint,
  state text,
  media_id uuid,
  processed_byte_size bigint,
  processed_sha256 text
)
language sql
security invoker
set search_path = pg_catalog
as $get$
  select r.id, r.processed_storage_path, r.mime_type, r.expected_byte_size,
         r.state, m.id, r.processed_byte_size, r.processed_sha256
  from kala_private.listing_media_upload_reservations r
  left join public.listing_media m on m.reservation_id = r.id
  where r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
    and r.storage_path = p_storage_path
  limit 1
$get$;

revoke all on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_listing_media_upload_reservation(uuid, uuid, text)
  to service_role;

drop function public.finalize_listing_media(uuid, uuid, text, text, bigint, bigint, smallint);

create function public.finalize_listing_media(
  p_owner_id uuid,
  p_listing_id uuid,
  p_storage_path text,
  p_processed_storage_path text,
  p_mime_type text,
  p_source_byte_size bigint,
  p_byte_size bigint,
  p_sha256 text,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_reservation kala_private.listing_media_upload_reservations%rowtype;
  v_existing public.listing_media%rowtype;
  v_new_id uuid;
  v_object_size bigint;
begin
  if p_owner_id is null or p_listing_id is null or p_storage_path is null
     or p_processed_storage_path is null or p_mime_type is null
     or p_source_byte_size is null or p_byte_size is null or p_sha256 is null
     or p_sort_order is null or p_sort_order < 0 or p_sort_order > 7
     or p_source_byte_size < 1 or p_source_byte_size > 52428800
     or p_byte_size < 1 or p_byte_size > 52428800
     or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.listing_media_upload_reservations r
  where r.storage_path = p_storage_path and r.owner_id = p_owner_id
    and r.listing_id = p_listing_id
  for update;
  if not found or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_source_byte_size
     or v_reservation.processed_storage_path is distinct from p_processed_storage_path
     or (v_reservation.state <> 'reserved' and v_reservation.state <> 'consumed') then
    raise exception 'Matching media reservation is unavailable' using errcode = '42501';
  end if;

  if v_reservation.state = 'consumed' then
    select m.* into v_existing from public.listing_media m
    where m.reservation_id = v_reservation.id;
    if not found or v_existing.storage_path is distinct from p_processed_storage_path
       or v_existing.mime_type is distinct from p_mime_type
       or v_existing.byte_size is distinct from p_byte_size
       or v_existing.content_sha256 is distinct from p_sha256
       or v_existing.sort_order is distinct from p_sort_order then
      raise exception 'Consumed reservation metadata conflicts with retry' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  if v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Media reservation has expired' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_storage_path
    and o.owner_id = p_owner_id::text
  for key share;
  if not found then
    raise exception 'Source media object is unavailable' using errcode = '42501';
  end if;

  select case when (o.metadata->>'size') ~ '^[0-9]+$'
    then (o.metadata->>'size')::bigint else null end
  into v_object_size
  from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_processed_storage_path
  for key share;
  if not found or v_object_size is distinct from p_byte_size then
    raise exception 'Processed media object is unavailable or has a size mismatch'
      using errcode = '42501';
  end if;

  insert into public.listing_media(
    listing_id, storage_path, mime_type, byte_size, sort_order,
    reservation_id, content_sha256
  ) values (
    p_listing_id, p_processed_storage_path, p_mime_type, p_byte_size,
    p_sort_order, v_reservation.id, p_sha256
  ) returning id into v_new_id;

  update kala_private.listing_media_upload_reservations
  set processed_mime_type = p_mime_type,
      processed_byte_size = p_byte_size,
      processed_sha256 = p_sha256,
      state = 'consumed',
      consumed_at = clock_timestamp()
  where id = v_reservation.id and state = 'reserved';

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_listing_media(uuid, uuid, text, text, text, bigint, bigint, text, smallint)
  to service_role;

commit;
