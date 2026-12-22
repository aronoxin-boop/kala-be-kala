-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- CI compiles this file against an isolated PostgreSQL 17 Supabase-compatible fixture.
-- Controlled media deletion and conservative orphan cleanup queue.
-- Depends on drafts 004, 005 and 006. Storage objects are ALWAYS removed
-- through the Storage API; database rows are never used to simulate file removal.

begin;

-- A finalized metadata row cannot be removed directly by a client.
revoke delete on public.ad_media from public, anon, authenticated;
grant select, update, delete on public.ad_media to service_role;

alter table public.ad_media
  add column if not exists deletion_state text not null default 'ready'
  check (deletion_state in ('ready','deleting'));

-- Claiming deletion makes the media unavailable to signed-URL delivery before
-- the Storage API call starts. Repeated claims are allowed for safe retries.
create or replace function public.claim_ad_media_delete(
  p_owner_id uuid,
  p_media_id uuid
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, public
as $claim$
declare
  v_path text;
  v_ad_id bigint;
begin
  if p_owner_id is null or p_media_id is null then
    raise exception 'Invalid media deletion request' using errcode = '22023';
  end if;

  select m.storage_path, m.ad_id
    into v_path, v_ad_id
  from public.ad_media m
  where m.id = p_media_id
  for update;

  if not found then
    return null;
  end if;

  perform 1
  from public.ads a
  where a.id = v_ad_id
    and a.owner_id = p_owner_id
    and a.status = 'draft'
  for update;

  if not found then
    raise exception 'Media is unavailable for deletion' using errcode = '42501';
  end if;

  update public.ad_media
    set deletion_state = 'deleting'
  where id = p_media_id;

  return v_path;
end
$claim$;

create or replace function public.finish_ad_media_delete(
  p_owner_id uuid,
  p_media_id uuid,
  p_storage_path text
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $finish$
declare
  v_deleted integer;
begin
  delete from public.ad_media m
  using public.ads a
  where m.id = p_media_id
    and m.ad_id = a.id
    and m.storage_path = p_storage_path
    and m.deletion_state = 'deleting'
    and a.owner_id = p_owner_id;

  get diagnostics v_deleted = row_count;
  return v_deleted = 1;
end
$finish$;

create or replace function public.release_ad_media_delete(
  p_owner_id uuid,
  p_media_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $release$
declare
  v_updated integer;
begin
  update public.ad_media m
    set deletion_state = 'ready'
  from public.ads a
  where m.id = p_media_id
    and m.ad_id = a.id
    and m.deletion_state = 'deleting'
    and a.owner_id = p_owner_id;

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end
$release$;

revoke all on function public.claim_ad_media_delete(uuid, uuid) from public, anon, authenticated;
revoke all on function public.finish_ad_media_delete(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.release_ad_media_delete(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_ad_media_delete(uuid, uuid) to service_role;
grant execute on function public.finish_ad_media_delete(uuid, uuid, text) to service_role;
grant execute on function public.release_ad_media_delete(uuid, uuid) to service_role;

-- A small internal queue makes orphan cleanup retryable and race-safe.
create table if not exists kala_private.ad_media_orphan_queue (
  storage_path text primary key,
  queued_at timestamptz not null default now(),
  claimed_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0)
);
revoke all on kala_private.ad_media_orphan_queue from public, anon, authenticated;
grant select, insert, update, delete on kala_private.ad_media_orphan_queue to service_role;

-- Queue only canonical files older than 24 hours that have no metadata row.
-- The Storage object row is locked while the queue claim is recorded. The
-- finalizer checks this queue before linking metadata, closing the race.
create or replace function kala_private.claim_ad_media_orphans(p_limit integer default 50)
returns table(storage_path text)
language plpgsql
security definer
set search_path = pg_catalog, public, storage, kala_private
as $orphans$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid orphan batch size' using errcode = '22023';
  end if;

  with candidates as (
    select o.name
    from storage.objects o
    where o.bucket_id = 'ad-media'
      and o.created_at < now() - interval '24 hours'
      and o.name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]{0,17}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
      and not exists (select 1 from public.ad_media m where m.storage_path = o.name)
      and not exists (
        select 1 from public.ads a
        where a.id = split_part(o.name, '/', 2)::bigint
          and a.status <> 'draft'
      )
    order by o.created_at
    limit p_limit
    for update of o skip locked
  )
  insert into kala_private.ad_media_orphan_queue(storage_path)
  select c.name from candidates c
  on conflict (storage_path) do nothing;

  return query
  with claimable as (
    select q.storage_path
    from kala_private.ad_media_orphan_queue q
    where q.claimed_at is null or q.claimed_at < now() - interval '10 minutes'
    order by q.queued_at
    limit p_limit
    for update skip locked
  )
  update kala_private.ad_media_orphan_queue q
    set claimed_at = now(), attempts = q.attempts + 1
  from claimable c
  where q.storage_path = c.storage_path
  returning q.storage_path;
end
$orphans$;

create or replace function kala_private.complete_ad_media_orphan(p_storage_path text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, kala_private
as $complete$
declare
  v_count integer;
begin
  delete from kala_private.ad_media_orphan_queue
  where storage_path = p_storage_path;
  get diagnostics v_count = row_count;
  return v_count = 1;
end
$complete$;

create or replace function kala_private.release_ad_media_orphan(p_storage_path text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, kala_private
as $release$
declare
  v_count integer;
begin
  update kala_private.ad_media_orphan_queue
    set claimed_at = null
  where storage_path = p_storage_path;
  get diagnostics v_count = row_count;
  return v_count = 1;
end
$release$;

revoke all on function kala_private.claim_ad_media_orphans(integer) from public, anon, authenticated;
revoke all on function kala_private.complete_ad_media_orphan(text) from public, anon, authenticated;
revoke all on function kala_private.release_ad_media_orphan(text) from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant execute on function kala_private.claim_ad_media_orphans(integer) to service_role;
grant execute on function kala_private.complete_ad_media_orphan(text) to service_role;
grant execute on function kala_private.release_ad_media_orphan(text) to service_role;


-- Public-schema RPC wrappers are callable only by the trusted service role.
-- The queue and its implementation remain in the non-exposed private schema.
create or replace function public.claim_ad_media_orphans(p_limit integer default 50)
returns table(storage_path text)
language sql
security invoker
set search_path = pg_catalog, kala_private
as $wrapper$
  select * from kala_private.claim_ad_media_orphans(p_limit)
$wrapper$;

create or replace function public.complete_ad_media_orphan(p_storage_path text)
returns boolean
language sql
security invoker
set search_path = pg_catalog, kala_private
as $wrapper$
  select kala_private.complete_ad_media_orphan(p_storage_path)
$wrapper$;

create or replace function public.release_ad_media_orphan(p_storage_path text)
returns boolean
language sql
security invoker
set search_path = pg_catalog, kala_private
as $wrapper$
  select kala_private.release_ad_media_orphan(p_storage_path)
$wrapper$;

revoke all on function public.claim_ad_media_orphans(integer) from public, anon, authenticated;
revoke all on function public.complete_ad_media_orphan(text) from public, anon, authenticated;
revoke all on function public.release_ad_media_orphan(text) from public, anon, authenticated;
grant execute on function public.claim_ad_media_orphans(integer) to service_role;
grant execute on function public.complete_ad_media_orphan(text) to service_role;
grant execute on function public.release_ad_media_orphan(text) to service_role;

-- Prevent finalization of an object that has been claimed by orphan cleanup.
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
set search_path = pg_catalog, public, kala_private
as $finalize$
declare
  v_ad_owner uuid;
  v_ad_status text;
  v_existing public.ad_media%rowtype;
  v_new_id uuid;
begin
  if p_owner_id is null or p_ad_id is null or p_ad_id < 1
     or p_storage_path is null or p_mime_type is null
     or p_byte_size is null or p_sort_order is null then
    raise exception 'Invalid media finalization request' using errcode = '22023';
  end if;

  if exists (
    select 1 from kala_private.ad_media_orphan_queue q
    where q.storage_path = p_storage_path
  ) then
    raise exception 'Media object is reserved for orphan cleanup' using errcode = '42501';
  end if;

  select a.owner_id, a.status into v_ad_owner, v_ad_status
  from public.ads a where a.id = p_ad_id for update;

  if not found or v_ad_owner is distinct from p_owner_id
     or v_ad_status is distinct from 'draft' then
    raise exception 'Ad is unavailable for media finalization' using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'ad-media' and o.name = p_storage_path
  for key share;

  if not found then
    raise exception 'Uploaded media object is unavailable' using errcode = '42501';
  end if;

  -- Re-check after acquiring the object lock: the orphan sweeper may have
  -- queued this path while finalization was waiting for the Storage row.
  if exists (
    select 1 from kala_private.ad_media_orphan_queue q
    where q.storage_path = p_storage_path
  ) then
    raise exception 'Media object is reserved for orphan cleanup' using errcode = '42501';
  end if;

  select m.* into v_existing from public.ad_media m where m.storage_path = p_storage_path;
  if found then
    if v_existing.ad_id = p_ad_id and v_existing.mime_type = p_mime_type
       and v_existing.byte_size = p_byte_size and v_existing.sort_order = p_sort_order then
      return v_existing.id;
    end if;
    raise exception 'Media path is already linked with different metadata' using errcode = '23505';
  end if;

  insert into public.ad_media(ad_id, storage_path, mime_type, byte_size, sort_order)
  values(p_ad_id, p_storage_path, p_mime_type, p_byte_size, p_sort_order)
  returning id into v_new_id;
  return v_new_id;
end
$finalize$;

revoke all on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  from public, anon, authenticated;
grant execute on function public.finalize_ad_media(uuid, bigint, text, text, bigint, smallint)
  to service_role;

commit;

-- Tests must verify: client cannot delete metadata; owner can only delete own
-- draft media via Edge Function; failed Storage API removal releases state;
-- successful removal deletes metadata; signed URL refuses deletion_state=deleting.
-- Orphan sweep must skip fresh files, linked files, active-ad files and malformed
-- paths, and only remove candidates through Storage API after a 24h grace period.
