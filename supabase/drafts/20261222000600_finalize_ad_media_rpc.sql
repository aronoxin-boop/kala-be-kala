-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Adds an atomic, idempotent metadata finalizer for the trusted Edge Function.
-- Requires public.ad_media from draft 004 and the service_role grant defined there.
-- This function does NOT inspect Storage bytes. The Edge Function must validate
-- the authenticated JWT, Storage object existence/metadata and file signature first.
-- The service role needs read access to ads for the ownership/status row lock.

begin;

-- SELECT FOR UPDATE also requires UPDATE privilege in PostgreSQL. This grant
-- is limited to the already-privileged service_role and is never granted to clients.
grant select, update on public.ads to service_role;
grant select, update on storage.objects to service_role;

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
set search_path = pg_catalog, public
as $function$
declare
  v_ad_owner uuid;
  v_ad_status text;
  v_existing public.ad_media%rowtype;
  v_new_id uuid;
begin
  if p_owner_id is null or p_ad_id is null or p_ad_id < 1 then
    raise exception 'Invalid media finalization request'
      using errcode = '22023';
  end if;

  if p_storage_path is null or p_mime_type is null
     or p_byte_size is null or p_sort_order is null then
    raise exception 'Invalid media finalization request'
      using errcode = '22023';
  end if;

  -- Serialize finalization against ad status/ownership changes.
  select a.owner_id, a.status
    into v_ad_owner, v_ad_status
  from public.ads a
  where a.id = p_ad_id
  for update;

  if not found or v_ad_owner is distinct from p_owner_id
     or v_ad_status is distinct from 'draft' then
    raise exception 'Ad is unavailable for media finalization'
      using errcode = '42501';
  end if;

  -- Hold a key-share lock on the actual Storage object until this transaction
  -- commits. This closes the race where an owner deletes an unlinked object
  -- after byte inspection but just before metadata insertion.
  perform 1
  from storage.objects o
  where o.bucket_id = 'ad-media'
    and o.name = p_storage_path
  for key share;

  if not found then
    raise exception 'Uploaded media object is unavailable'
      using errcode = '42501';
  end if;

  -- Idempotent retry: same path and exact metadata returns the existing ID.
  select m.* into v_existing
  from public.ad_media m
  where m.storage_path = p_storage_path;

  if found then
    if v_existing.ad_id = p_ad_id
       and v_existing.mime_type = p_mime_type
       and v_existing.byte_size = p_byte_size
       and v_existing.sort_order = p_sort_order then
      return v_existing.id;
    end if;

    raise exception 'Media path is already linked with different metadata'
      using errcode = '23505';
  end if;

  insert into public.ad_media (
    ad_id, storage_path, mime_type, byte_size, sort_order
  )
  values (
    p_ad_id, p_storage_path, p_mime_type, p_byte_size, p_sort_order
  )
  returning id into v_new_id;

  return v_new_id;
end
$function$;

-- Functions are executable by PUBLIC by default. Restrict this RPC to the
-- trusted service role; Edge Function code must validate the caller's JWT.
revoke all on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  to service_role;


-- Per-user fixed-window limit for the Edge Function's finalization endpoint.
-- One row per user avoids unbounded growth from per-minute buckets.
create table if not exists kala_private.ad_media_finalize_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count smallint not null check (request_count between 1 and 20)
);

revoke all on table kala_private.ad_media_finalize_rate_limits
  from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant select, insert, update on table kala_private.ad_media_finalize_rate_limits
  to service_role;

create or replace function public.consume_ad_media_finalize_quota(
  p_owner_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, kala_private
as $quota$
declare
  v_count smallint;
  v_window timestamptz := pg_catalog.date_trunc('minute', pg_catalog.clock_timestamp());
begin
  if p_owner_id is null then
    raise exception 'Invalid quota subject' using errcode = '22023';
  end if;

  insert into kala_private.ad_media_finalize_rate_limits (
    user_id, window_start, request_count
  )
  values (p_owner_id, v_window, 1)
  on conflict (user_id) do update
    set window_start = excluded.window_start,
        request_count = case
          when kala_private.ad_media_finalize_rate_limits.window_start = excluded.window_start
            then kala_private.ad_media_finalize_rate_limits.request_count + 1
          else 1
        end
    where kala_private.ad_media_finalize_rate_limits.window_start <> excluded.window_start
       or kala_private.ad_media_finalize_rate_limits.request_count < 20
  returning request_count into v_count;

  return v_count is not null;
end
$quota$;

revoke all on function public.consume_ad_media_finalize_quota(uuid)
  from public, anon, authenticated;
grant execute on function public.consume_ad_media_finalize_quota(uuid)
  to service_role;

commit;

-- ISOLATED TESTS REQUIRED:
-- service_role can finalize only an owned draft ad.
-- A wrong owner, missing ad/object, active ad or malformed metadata is rejected.
-- A repeated exact request returns the original media UUID without duplication.
-- Same path with changed metadata is rejected.
-- Concurrent finalize requests still respect the ad_media eight-row trigger.
-- No client role can execute this RPC.
