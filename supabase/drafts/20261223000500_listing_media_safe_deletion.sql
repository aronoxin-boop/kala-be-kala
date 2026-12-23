-- DRAFT ONLY — not applied to the connected Supabase project.
-- Safe UUID listing-media deletion through the private Storage API.
-- Requires 20261223000100 and 20261223000200.

begin;

create table kala_private.listing_media_delete_rate_limits (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count between 1 and 11)
);
revoke all on kala_private.listing_media_delete_rate_limits from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant select, insert, update, delete on kala_private.listing_media_delete_rate_limits to service_role;

create or replace function public.consume_listing_media_delete_quota(p_owner_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $quota$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
begin
  if p_owner_id is null then
    raise exception 'Invalid deletion quota identity' using errcode = '22023';
  end if;
  insert into kala_private.listing_media_delete_rate_limits(owner_id, window_started_at, request_count)
  values (p_owner_id, v_now, 1)
  on conflict (owner_id) do update
    set window_started_at = case
          when kala_private.listing_media_delete_rate_limits.window_started_at <= v_now - interval '1 minute'
            then v_now else kala_private.listing_media_delete_rate_limits.window_started_at end,
        request_count = case
          when kala_private.listing_media_delete_rate_limits.window_started_at <= v_now - interval '1 minute'
            then 1 else least(kala_private.listing_media_delete_rate_limits.request_count + 1, 11) end
  returning request_count into v_count;
  return v_count <= 10;
end
$quota$;

create or replace function public.claim_listing_media_delete(p_owner_id uuid, p_media_id uuid)
returns text
language plpgsql
security invoker
set search_path = pg_catalog
as $claim$
declare
  v_path text;
  v_listing_id uuid;
  v_state text;
begin
  if p_owner_id is null or p_media_id is null then
    raise exception 'Invalid media deletion request' using errcode = '22023';
  end if;
  select m.storage_path, m.listing_id, m.deletion_state
    into v_path, v_listing_id, v_state
  from public.listing_media m
  where m.id = p_media_id
  for update;
  if not found then return null; end if;

  perform 1 from public.listings l
  where l.id = v_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Media is unavailable for deletion' using errcode = '42501';
  end if;

  if v_state not in ('ready','deleting') then
    raise exception 'Media is unavailable for deletion' using errcode = '42501';
  end if;
  update public.listing_media set deletion_state = 'deleting'
  where id = p_media_id;
  return v_path;
end
$claim$;

create or replace function public.finish_listing_media_delete(p_owner_id uuid, p_media_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $finish$
declare
  v_listing_id uuid;
begin
  if p_owner_id is null or p_media_id is null then
    raise exception 'Invalid media deletion request' using errcode = '22023';
  end if;
  select m.listing_id into v_listing_id
  from public.listing_media m
  where m.id = p_media_id and m.deletion_state = 'deleting'
  for update;
  if not found then return false; end if;
  perform 1 from public.listings l
  where l.id = v_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Media is unavailable for deletion' using errcode = '42501';
  end if;
  delete from public.listing_media where id = p_media_id;
  return true;
end
$finish$;

create or replace function public.restore_listing_media_after_delete_failure(p_owner_id uuid, p_media_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $restore$
declare
  v_listing_id uuid;
begin
  select m.listing_id into v_listing_id
  from public.listing_media m
  where m.id = p_media_id and m.deletion_state = 'deleting'
  for update;
  if not found then return false; end if;
  perform 1 from public.listings l
  where l.id = v_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Media is unavailable for restoration' using errcode = '42501';
  end if;
  update public.listing_media set deletion_state = 'ready' where id = p_media_id;
  return true;
end
$restore$;

revoke all on function public.consume_listing_media_delete_quota(uuid) from public, anon, authenticated;
revoke all on function public.claim_listing_media_delete(uuid, uuid) from public, anon, authenticated;
revoke all on function public.finish_listing_media_delete(uuid, uuid) from public, anon, authenticated;
revoke all on function public.restore_listing_media_after_delete_failure(uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_listing_media_delete_quota(uuid) to service_role;
grant execute on function public.claim_listing_media_delete(uuid, uuid) to service_role;
grant execute on function public.finish_listing_media_delete(uuid, uuid) to service_role;
grant execute on function public.restore_listing_media_after_delete_failure(uuid, uuid) to service_role;
grant select, update, delete on public.listing_media to service_role;
grant select, update on public.listings to service_role;

commit;
