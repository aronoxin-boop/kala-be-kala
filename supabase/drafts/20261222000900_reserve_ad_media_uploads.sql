-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Atomic upload reservations. Apply after drafts 004 through 008.
-- Storage objects are still created/removed only through the Supabase Storage API.

begin;

create table kala_private.ad_media_upload_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  ad_id bigint not null references public.ads(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in
    ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
  expected_byte_size bigint not null check (expected_byte_size between 1 and 52428800),
  state text not null default 'reserved'
    check (state in ('reserved','consumed','expired')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  constraint ad_media_reservation_expiry check (expires_at > created_at),
  constraint ad_media_reservation_consumed_state check (
    (state = 'consumed' and consumed_at is not null)
    or (state <> 'consumed' and consumed_at is null)
  ),
  constraint ad_media_reservation_path_shape check (
    storage_path ~* (
      '^' || owner_id::text || '/' || ad_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
    )
  )
);

create index ad_media_reservations_active_ad_idx
  on kala_private.ad_media_upload_reservations(ad_id, expires_at)
  where state = 'reserved';
create index ad_media_reservations_active_owner_idx
  on kala_private.ad_media_upload_reservations(owner_id, expires_at)
  where state = 'reserved';

revoke all on kala_private.ad_media_upload_reservations from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant select, insert, update, delete
  on kala_private.ad_media_upload_reservations to service_role;

-- This RPC is called only after the Edge Function verifies the user's JWT.
-- The caller-supplied owner ID must come from auth.getUser(), never request JSON.
create or replace function public.reserve_ad_media_upload(
  p_owner_id uuid,
  p_ad_id bigint,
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
  v_existing kala_private.ad_media_upload_reservations%rowtype;
  v_reservation_id uuid;
  v_count integer;
  v_bytes bigint;
  v_extension text;
begin
  if p_owner_id is null or p_ad_id is null or p_ad_id < 1
     or p_storage_path is null or p_mime_type is null
     or p_expected_byte_size is null then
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
  if v_extension is null
     or p_storage_path !~* (
       '^' || p_owner_id::text || '/' || p_ad_id::text ||
       '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](' ||
       v_extension || ')$'
     ) then
    raise exception 'Invalid media reservation path or MIME type' using errcode = '22023';
  end if;

  -- Lock the parent ad to serialize all slot and byte-budget reservations.
  perform 1 from public.ads a
  where a.id = p_ad_id and a.owner_id = p_owner_id and a.status = 'draft'
  for update;
  if not found then
    raise exception 'Ad is unavailable for media upload' using errcode = '42501';
  end if;

  -- Serialize the per-user concurrent-reservation ceiling across different ads.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ad-media-reservation:' || p_owner_id::text, 0)
  );

  select r.* into v_existing
  from kala_private.ad_media_upload_reservations r
  where r.storage_path = p_storage_path
  for update;
  if found then
    if v_existing.owner_id = p_owner_id and v_existing.ad_id = p_ad_id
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
  from kala_private.ad_media_upload_reservations r
  where r.owner_id = p_owner_id and r.state = 'reserved'
    and r.expires_at > clock_timestamp();
  if v_count >= 8 then
    raise exception 'Too many concurrent media reservations' using errcode = 'check_violation';
  end if;

  select
    (select count(*)::integer from public.ad_media m
      where m.ad_id = p_ad_id and m.deletion_state = 'ready')
    + (select count(*)::integer from kala_private.ad_media_upload_reservations r
      where r.ad_id = p_ad_id and r.state = 'reserved'
        and r.expires_at > clock_timestamp()),
    (select coalesce(sum(m.byte_size), 0)::bigint from public.ad_media m
      where m.ad_id = p_ad_id and m.deletion_state = 'ready')
    + (select coalesce(sum(r.expected_byte_size), 0)::bigint
      from kala_private.ad_media_upload_reservations r
      where r.ad_id = p_ad_id and r.state = 'reserved'
        and r.expires_at > clock_timestamp())
  into v_count, v_bytes;

  if v_count >= 8 then
    raise exception 'Ad media file limit reached' using errcode = 'check_violation';
  end if;
  if v_bytes + p_expected_byte_size > 125829120 then
    raise exception 'Ad media byte budget exceeded' using errcode = 'check_violation';
  end if;

  insert into kala_private.ad_media_upload_reservations(
    owner_id, ad_id, storage_path, mime_type, expected_byte_size, expires_at
  ) values (
    p_owner_id, p_ad_id, p_storage_path, p_mime_type, p_expected_byte_size,
    clock_timestamp() + interval '15 minutes'
  ) returning id into v_reservation_id;

  return v_reservation_id;
end
$reserve$;

revoke all on function public.reserve_ad_media_upload(uuid, bigint, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_ad_media_upload(uuid, bigint, text, text, bigint)
  to service_role;

-- Narrow predicate for the Storage INSERT policy. No reservation data is exposed.
create or replace function kala_private.has_valid_ad_media_upload_reservation(p_storage_path text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $predicate$
  select exists (
    select 1 from kala_private.ad_media_upload_reservations r
    join public.ads a on a.id = r.ad_id
    where r.storage_path = p_storage_path
      and r.owner_id = (select auth.uid())
      and r.state = 'reserved'
      and r.expires_at > clock_timestamp()
      and a.owner_id = r.owner_id
      and a.status = 'draft'
  )
$predicate$;

revoke all on function kala_private.has_valid_ad_media_upload_reservation(text)
  from public, anon;
grant usage on schema kala_private to authenticated;
grant execute on function kala_private.has_valid_ad_media_upload_reservation(text)
  to authenticated;

drop policy ad_media_storage_owner_upload on storage.objects;
create policy ad_media_storage_owner_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ad-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and kala_private.has_valid_ad_media_upload_reservation(name)
);

-- Finalization consumes the matching reservation in the same transaction that
-- inserts metadata. Actual MIME/size must already have been verified by Edge.
create or replace function public.finalize_ad_media(
  p_owner_id uuid,
  p_ad_id bigint,
  p_storage_path text,
  p_mime_type text,
  p_byte_size bigint,
  p_sort_order smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_ad_owner uuid;
  v_ad_status text;
  v_reservation kala_private.ad_media_upload_reservations%rowtype;
  v_existing public.ad_media%rowtype;
  v_new_id uuid;
begin
  if p_owner_id is null or p_ad_id is null or p_ad_id < 1
     or p_storage_path is null or p_mime_type is null
     or p_byte_size is null or p_sort_order is null
     or p_sort_order < 0 or p_sort_order > 7 then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  select a.owner_id, a.status into v_ad_owner, v_ad_status
  from public.ads a where a.id = p_ad_id for update;
  if not found or v_ad_owner is distinct from p_owner_id
     or v_ad_status is distinct from 'draft' then
    raise exception 'Ad is unavailable for media finalization' using errcode = '42501';
  end if;

  select r.* into v_reservation
  from kala_private.ad_media_upload_reservations r
  where r.storage_path = p_storage_path
  for update;

  if not found then
    raise exception 'A valid upload reservation is required' using errcode = '42501';
  end if;

  select m.* into v_existing from public.ad_media m where m.storage_path = p_storage_path;
  if found then
    if v_existing.ad_id = p_ad_id and v_existing.mime_type = p_mime_type
       and v_existing.byte_size = p_byte_size and v_existing.sort_order = p_sort_order
       and v_reservation.state = 'consumed' then
      return v_existing.id;
    end if;
    raise exception 'Media path is already linked with different metadata' using errcode = '23505';
  end if;

  if v_reservation.owner_id is distinct from p_owner_id
     or v_reservation.ad_id is distinct from p_ad_id
     or v_reservation.mime_type is distinct from p_mime_type
     or v_reservation.expected_byte_size is distinct from p_byte_size
     or v_reservation.state is distinct from 'reserved'
     or v_reservation.expires_at <= clock_timestamp() then
    raise exception 'Upload reservation is invalid, expired or mismatched'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from kala_private.ad_media_orphan_queue q
    where q.storage_path = p_storage_path
  ) then
    raise exception 'Media object is reserved for orphan cleanup' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'ad-media' and o.name = p_storage_path
  for key share;
  if not found then
    raise exception 'Uploaded media object is unavailable' using errcode = '42501';
  end if;

  if exists (
    select 1 from kala_private.ad_media_orphan_queue q
    where q.storage_path = p_storage_path
  ) then
    raise exception 'Media object is reserved for orphan cleanup' using errcode = '42501';
  end if;

  insert into public.ad_media(ad_id, storage_path, mime_type, byte_size, sort_order)
  values(p_ad_id, p_storage_path, p_mime_type, p_byte_size, p_sort_order)
  returning id into v_new_id;

  update kala_private.ad_media_upload_reservations
    set state = 'consumed', consumed_at = clock_timestamp()
  where id = v_reservation.id;

  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  to service_role;

commit;

-- Initial limits (8 files, 50 MiB/file, 120 MiB/ad, 8 concurrent reservations,
-- 15-minute expiry) are conservative draft values and must be load/UX tested.
-- No daily quota is hard-coded. Expired reservations stop consuming slots/budget;
-- orphan objects are removed later through the Storage API worker, never SQL.
