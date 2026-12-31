-- DRAFT ONLY — do not apply to either connected Supabase project.
-- Server-side idempotent listing-media reservation keyed by a durable client UUID.
-- Requires 20261231000100_immutable_listing_media_finalization.sql.

begin;

alter table kala_private.listing_media_upload_reservations
  add column client_request_id uuid;

create unique index listing_media_reservation_client_request_uidx
  on kala_private.listing_media_upload_reservations(owner_id, listing_id, client_request_id)
  where client_request_id is not null;

create or replace function public.reserve_listing_media_upload_idempotent(
  p_owner_id uuid,
  p_listing_id uuid,
  p_client_request_id uuid,
  p_mime_type text,
  p_expected_byte_size bigint
)
returns table(
  reservation_id uuid,
  storage_path text,
  reservation_status text,
  media_id uuid
)
language plpgsql
security invoker
set search_path = pg_catalog
as $reserve$
declare
  v_existing kala_private.listing_media_upload_reservations%rowtype;
  v_reservation_id uuid;
  v_storage_path text;
  v_processed_storage_path text;
  v_extension text;
  v_count integer;
  v_bytes bigint;
  v_media_id uuid;
begin
  if p_owner_id is null or p_listing_id is null or p_client_request_id is null
     or p_mime_type is null or p_expected_byte_size is null
     or p_expected_byte_size < 1 or p_expected_byte_size > 52428800 then
    raise exception 'Invalid idempotent media reservation request' using errcode = '22023';
  end if;

  v_extension := case p_mime_type
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'video/mp4' then 'mp4'
    when 'video/webm' then 'webm'
    else null
  end;
  if v_extension is null then
    raise exception 'Unsupported media MIME type' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for media upload' using errcode = '42501';
  end if;

  -- Serialize retries of this exact logical client request, not all uploads by
  -- an owner. The unique index remains the final concurrency guard.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'listing-media-request:' || p_owner_id::text || ':' ||
      p_listing_id::text || ':' || p_client_request_id::text, 0
    )
  );

  select r.* into v_existing
  from kala_private.listing_media_upload_reservations r
  where r.owner_id = p_owner_id and r.listing_id = p_listing_id
    and r.client_request_id = p_client_request_id
  for update;

  if found then
    if v_existing.mime_type is distinct from p_mime_type
       or v_existing.expected_byte_size is distinct from p_expected_byte_size then
      raise exception 'Client request key was reused with conflicting media metadata'
        using errcode = '22023';
    end if;

    if v_existing.state = 'consumed' then
      select m.id into v_media_id
      from public.listing_media m where m.reservation_id = v_existing.id;
      if v_media_id is null then
        raise exception 'Consumed reservation has no finalized media record'
          using errcode = '23514';
      end if;
      return query select v_existing.id, v_existing.storage_path, 'finalized'::text, v_media_id;
      return;
    end if;

    if v_existing.state = 'expired'
       or v_existing.expires_at <= clock_timestamp() then
      if v_existing.state = 'reserved' then
        update kala_private.listing_media_upload_reservations r
        set state = 'expired'
        where r.id = v_existing.id and r.state = 'reserved';
      end if;
      return query select v_existing.id, v_existing.storage_path, 'expired'::text, null::uuid;
      return;
    end if;

    return query select v_existing.id, v_existing.storage_path, 'reserved'::text, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('listing-media-reservation:' || p_owner_id::text, 0)
  );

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

  v_reservation_id := gen_random_uuid();
  v_storage_path := p_owner_id::text || '/' || p_listing_id::text || '/' ||
    gen_random_uuid()::text || '.' || v_extension;
  v_processed_storage_path := p_owner_id::text || '/' || p_listing_id::text || '/' ||
    gen_random_uuid()::text || '.' || v_extension;

  insert into kala_private.listing_media_upload_reservations(
    id, owner_id, listing_id, storage_path, processed_storage_path, mime_type,
    expected_byte_size, state, expires_at, client_request_id
  ) values (
    v_reservation_id, p_owner_id, p_listing_id, v_storage_path,
    v_processed_storage_path, p_mime_type, p_expected_byte_size, 'reserved',
    clock_timestamp() + interval '15 minutes', p_client_request_id
  );

  return query select v_reservation_id, v_storage_path, 'reserved'::text, null::uuid;
end
$reserve$;

revoke all on function public.reserve_listing_media_upload_idempotent(uuid, uuid, uuid, text, bigint)
  from public, anon, authenticated;
grant execute on function public.reserve_listing_media_upload_idempotent(uuid, uuid, uuid, text, bigint)
  to service_role;

commit;
