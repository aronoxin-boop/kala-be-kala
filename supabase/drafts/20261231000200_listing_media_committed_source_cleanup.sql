-- DRAFT ONLY — apply after 20261223000600_listing_media_orphan_cleanup.sql.
-- Extends bounded cleanup to committed source objects and abandoned derivatives.
begin;

create index listing_media_consumed_source_cleanup_idx
  on kala_private.listing_media_upload_reservations(cleanup_state, cleanup_claimed_at, expires_at)
  where state = 'consumed' and source_cleanup_pending;

drop function public.claim_listing_media_upload_orphans(integer);

create function public.claim_listing_media_upload_orphans(p_limit integer default 30)
returns table(
  reservation_id uuid,
  storage_path text,
  processed_storage_path text,
  attempt integer,
  lease_token uuid
)
language plpgsql
security invoker
set search_path = pg_catalog
as $claim$
begin
  if p_limit is null or p_limit < 1 or p_limit > 30 then
    raise exception 'Invalid cleanup batch size' using errcode = '22023';
  end if;

  with expired_batch as (
    select r.id
    from kala_private.listing_media_upload_reservations r
    where r.state = 'reserved' and r.expires_at <= clock_timestamp()
      and r.cleanup_state = 'waiting'
    order by r.expires_at, r.id
    for update skip locked
    limit (p_limit * 10)
  )
  update kala_private.listing_media_upload_reservations r
  set state = 'expired', cleanup_state = 'pending'
  from expired_batch b
  where r.id = b.id;

  update kala_private.listing_media_upload_reservations r
  set cleanup_state = 'dead', cleanup_claimed_at = null, cleanup_lease_token = null
  where r.state in ('expired','consumed') and r.cleanup_state = 'claimed'
    and r.cleanup_attempts >= 20
    and r.cleanup_claimed_at <= clock_timestamp() - interval '10 minutes';

  return query
  with candidates as (
    select r.id
    from kala_private.listing_media_upload_reservations r
    where (
      (r.state = 'expired' and r.cleanup_state in ('pending','claimed'))
      or
      (r.state = 'consumed' and r.source_cleanup_pending
        and r.cleanup_state in ('waiting','pending','claimed'))
    )
      and (r.cleanup_state <> 'claimed'
        or r.cleanup_claimed_at <= clock_timestamp() - interval '10 minutes')
      and r.cleanup_attempts < 20
    order by r.expires_at, r.id
    for update skip locked
    limit p_limit
  )
  update kala_private.listing_media_upload_reservations r
  set cleanup_state = 'claimed',
      cleanup_claimed_at = clock_timestamp(),
      cleanup_lease_token = gen_random_uuid(),
      cleanup_attempts = r.cleanup_attempts + 1
  from candidates c
  where r.id = c.id
  returning r.id, r.storage_path, r.processed_storage_path,
    r.cleanup_attempts, r.cleanup_lease_token;
end
$claim$;

create or replace function public.release_listing_media_upload_orphan(
  p_reservation_id uuid, p_lease_token uuid
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $release$
declare v_rows integer;
begin
  update kala_private.listing_media_upload_reservations
  set cleanup_state = case when cleanup_attempts >= 20 then 'dead' else 'pending' end,
      cleanup_claimed_at = null, cleanup_lease_token = null
  where id = p_reservation_id and state in ('expired','consumed')
    and cleanup_state = 'claimed' and cleanup_lease_token = p_lease_token
    and p_lease_token is not null;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$release$;

create or replace function public.complete_listing_media_upload_orphan(
  p_reservation_id uuid, p_lease_token uuid
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $complete$
declare v_rows integer;
begin
  update kala_private.listing_media_upload_reservations
  set cleanup_state = 'done', cleanup_claimed_at = null,
      cleanup_lease_token = null, cleanup_completed_at = clock_timestamp(),
      source_cleanup_pending = false
  where id = p_reservation_id and state in ('expired','consumed')
    and cleanup_state = 'claimed' and cleanup_lease_token = p_lease_token
    and p_lease_token is not null;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$complete$;

revoke all on function public.claim_listing_media_upload_orphans(integer)
  from public, anon, authenticated;
revoke all on function public.release_listing_media_upload_orphan(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.complete_listing_media_upload_orphan(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_listing_media_upload_orphans(integer) to service_role;
grant execute on function public.release_listing_media_upload_orphan(uuid, uuid) to service_role;
grant execute on function public.complete_listing_media_upload_orphan(uuid, uuid) to service_role;

commit;
