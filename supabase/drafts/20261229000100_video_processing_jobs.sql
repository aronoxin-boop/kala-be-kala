-- DRAFT ONLY — NOT APPLIED to beta or production Supabase.
-- Durable video job queue with idempotent enqueue, lease fencing and retry/finalize.
-- Requires: public.listings, public.listing_media, auth.users, kala_private schema,
-- the existing listing-media source bucket, and a private video-derived-private bucket.
-- This draft does NOT create either bucket.
-- Worker must not receive database credentials; a separate trusted adapter calls these RPCs.

begin;

create table kala_private.video_processing_jobs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  idempotency_key uuid not null unique,
  owner_id uuid not null references auth.users(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  source_storage_path text not null,
  source_generation uuid not null,
  worker_profile text not null check (worker_profile = 'kbb-h264-aac-v1'),
  state text not null default 'queued'
    check (state in ('queued','processing','retry_wait','ready','failed','cancelled')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  max_attempts integer not null default 5 check (max_attempts between 1 and 5),
  available_at timestamptz not null default pg_catalog.clock_timestamp(),
  lease_token uuid,
  lease_expires_at timestamptz,
  worker_id text,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,64}$'),
  output_storage_path text,
  poster_storage_path text,
  output_byte_size bigint,
  duration_seconds numeric(6,3),
  width integer,
  height integer,
  frame_rate numeric(6,3),
  has_audio boolean,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  ready_at timestamptz,
  constraint video_job_source_generation_unique
    unique (listing_id, source_generation, worker_profile),
  constraint video_job_source_path_shape check (
    pg_catalog.array_length(pg_catalog.string_to_array(source_storage_path, '/'), 1) = 3
    and pg_catalog.split_part(source_storage_path, '/', 1) = owner_id::text
    and pg_catalog.split_part(source_storage_path, '/', 2) = listing_id::text
    and pg_catalog.split_part(source_storage_path, '/', 3) ~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](mp4|webm)$'
  ),
  constraint video_job_lease_consistency check (
    (state = 'processing' and lease_token is not null and lease_expires_at is not null)
    or (state <> 'processing' and lease_token is null and lease_expires_at is null)
  ),
  constraint video_job_ready_consistency check (
    (state = 'ready' and output_storage_path is not null and poster_storage_path is not null
      and output_byte_size between 1 and 26214400
      and duration_seconds > 0 and duration_seconds <= 30
      and width between 1 and 1920 and height between 1 and 1080
      and frame_rate > 0 and frame_rate <= 30 and has_audio is not null
      and ready_at is not null)
    or state <> 'ready'
  )
);

create index video_jobs_claim_idx
  on kala_private.video_processing_jobs(state, available_at, created_at)
  where state in ('queued','retry_wait','processing');

create index video_jobs_owner_pending_idx
  on kala_private.video_processing_jobs(owner_id, created_at desc)
  where state in ('queued','processing','retry_wait');

create table kala_private.video_processing_manifests (
  job_id uuid primary key references kala_private.video_processing_jobs(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  output_storage_path text not null unique,
  poster_storage_path text not null unique,
  output_byte_size bigint not null check (output_byte_size between 1 and 26214400),
  duration_seconds numeric(6,3) not null check (duration_seconds > 0 and duration_seconds <= 30),
  width integer not null check (width between 1 and 1920),
  height integer not null check (height between 1 and 1080),
  frame_rate numeric(6,3) not null check (frame_rate > 0 and frame_rate <= 30),
  has_audio boolean not null,
  worker_profile text not null check (worker_profile = 'kbb-h264-aac-v1'),
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);

revoke all on kala_private.video_processing_jobs from public, anon, authenticated;
revoke all on kala_private.video_processing_manifests from public, anon, authenticated;
grant usage on schema kala_private to service_role;
grant select, insert, update, delete on kala_private.video_processing_jobs to service_role;
grant select, insert, update, delete on kala_private.video_processing_manifests to service_role;
grant select on public.listings, storage.objects to service_role;

-- Idempotent enqueue. The trusted API supplies a fresh UUID idempotency key
-- and immutable source generation; conflicts return the existing logical job.
create or replace function public.enqueue_video_processing_job(
  p_idempotency_key uuid,
  p_owner_id uuid,
  p_listing_id uuid,
  p_source_storage_path text,
  p_source_generation uuid,
  p_worker_profile text default 'kbb-h264-aac-v1'
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog
as $enqueue$
declare
  v_id uuid;
  v_existing kala_private.video_processing_jobs%rowtype;
  v_matches integer;
begin
  if p_idempotency_key is null or p_owner_id is null or p_listing_id is null
     or p_source_generation is null or p_source_storage_path is null
     or p_worker_profile is distinct from 'kbb-h264-aac-v1' then
    raise exception 'Invalid video job request' using errcode = '22023';
  end if;

  perform 1 from public.listings l
  where l.id = p_listing_id and l.owner_id = p_owner_id
    and l.status = 'draft' and l.deleted_at is null
  for update;
  if not found then
    raise exception 'Listing is unavailable for video processing' using errcode = '42501';
  end if;

  perform 1 from public.listing_media m
  where m.listing_id = p_listing_id and m.storage_path = p_source_storage_path
    and m.mime_type in ('video/mp4','video/webm') and m.deletion_state = 'ready';
  if not found then
    raise exception 'Source video is not registered as ready listing media'
      using errcode = '42501';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'listing-media' and o.name = p_source_storage_path
    and o.owner_id = p_owner_id::text;
  if not found then
    raise exception 'Source video object is unavailable' using errcode = '42501';
  end if;

  insert into kala_private.video_processing_jobs(
    idempotency_key, owner_id, listing_id, source_storage_path,
    source_generation, worker_profile
  ) values (
    p_idempotency_key, p_owner_id, p_listing_id, p_source_storage_path,
    p_source_generation, p_worker_profile
  )
  on conflict do nothing
  returning id into v_id;

  if v_id is not null then return v_id; end if;

  select count(*)::integer into v_matches
  from kala_private.video_processing_jobs j
  where j.idempotency_key = p_idempotency_key
     or (j.listing_id = p_listing_id and j.source_generation = p_source_generation
         and j.worker_profile = p_worker_profile);
  if v_matches <> 1 then
    raise exception 'Video idempotency key conflicts with a different request'
      using errcode = '23505';
  end if;

  select j.* into v_existing
  from kala_private.video_processing_jobs j
  where j.idempotency_key = p_idempotency_key
     or (j.listing_id = p_listing_id and j.source_generation = p_source_generation
         and j.worker_profile = p_worker_profile)
  for update;

  if not found or v_existing.idempotency_key <> p_idempotency_key
     or v_existing.owner_id <> p_owner_id
     or v_existing.listing_id <> p_listing_id
     or v_existing.source_storage_path <> p_source_storage_path
     or v_existing.source_generation <> p_source_generation
     or v_existing.worker_profile <> p_worker_profile then
    raise exception 'Video idempotency key conflicts with a different request'
      using errcode = '23505';
  end if;
  return v_existing.id;
end
$enqueue$;

-- Claim one job atomically. Expired leases are reclaimed with a new fencing token.
create or replace function public.claim_video_processing_job(
  p_worker_id text,
  p_lease_seconds integer default 180
)
returns table(
  job_id uuid, lease_token uuid, source_storage_path text,
  source_generation uuid, worker_profile text, attempt integer
)
language plpgsql
security invoker
set search_path = pg_catalog
as $claim$
begin
  if p_worker_id is null or pg_catalog.length(p_worker_id) not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'Invalid video worker claim parameters' using errcode = '22023';
  end if;

  update kala_private.video_processing_jobs j
  set state = 'failed', lease_token = null, lease_expires_at = null,
      worker_id = null, last_error_code = 'ATTEMPTS_EXHAUSTED',
      updated_at = pg_catalog.clock_timestamp()
  where j.state = 'processing' and j.lease_expires_at <= pg_catalog.clock_timestamp()
    and j.attempt_count >= j.max_attempts;

  return query
  with candidate as (
    select j.id
    from kala_private.video_processing_jobs j
    where j.attempt_count < j.max_attempts
      and (
        j.state = 'queued'
        or (j.state = 'retry_wait' and j.available_at <= pg_catalog.clock_timestamp())
        or (j.state = 'processing' and j.lease_expires_at <= pg_catalog.clock_timestamp())
      )
    order by j.available_at, j.created_at, j.id
    for update skip locked
    limit 1
  )
  update kala_private.video_processing_jobs j
  set state = 'processing',
      lease_token = pg_catalog.gen_random_uuid(),
      lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
      worker_id = p_worker_id,
      attempt_count = j.attempt_count + 1,
      updated_at = pg_catalog.clock_timestamp()
  from candidate c
  where j.id = c.id
  returning j.id, j.lease_token, j.source_storage_path,
    j.source_generation, j.worker_profile, j.attempt_count;
end
$claim$;

create or replace function public.heartbeat_video_processing_job(
  p_job_id uuid, p_lease_token uuid, p_lease_seconds integer default 180
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $heartbeat$
declare v_rows integer;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;
  update kala_private.video_processing_jobs
  set lease_expires_at = pg_catalog.clock_timestamp() + pg_catalog.make_interval(secs => p_lease_seconds),
      updated_at = pg_catalog.clock_timestamp()
  where id = p_job_id and state = 'processing'
    and lease_token = p_lease_token and lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$heartbeat$;

create or replace function public.retry_video_processing_job(
  p_job_id uuid, p_lease_token uuid, p_error_code text, p_retryable boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $retry$
declare v_rows integer;
begin
  if p_error_code is null
     or p_error_code !~ '^[A-Z0-9_]{1,64}$'
     or p_retryable is null then
    raise exception 'Invalid video processing error code' using errcode = '22023';
  end if;
  update kala_private.video_processing_jobs j
  set state = case when p_retryable and j.attempt_count < j.max_attempts
                   then 'retry_wait' else 'failed' end,
      available_at = case when p_retryable and j.attempt_count < j.max_attempts
        then pg_catalog.clock_timestamp()
          + pg_catalog.make_interval(secs =>
              (15 * pg_catalog.power(2::numeric, greatest(j.attempt_count - 1, 0)))::integer
              + (pg_catalog.random() * 10)::integer)
        else j.available_at end,
      lease_token = null, lease_expires_at = null, worker_id = null,
      last_error_code = p_error_code, updated_at = pg_catalog.clock_timestamp()
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token and j.lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$retry$;

-- Finalize only after the trusted adapter has uploaded immutable objects to
-- the private bucket. This creates an internal manifest; it does not publish media.
create or replace function public.finalize_video_processing_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_output_storage_path text,
  p_poster_storage_path text,
  p_output_byte_size bigint,
  p_duration_seconds numeric,
  p_width integer,
  p_height integer,
  p_frame_rate numeric,
  p_has_audio boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_job kala_private.video_processing_jobs%rowtype;
  v_rows integer;
  v_prefix text;
begin
  select j.* into v_job from kala_private.video_processing_jobs j
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token
    and j.lease_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not found then return false; end if;

  v_prefix := 'video-derived/' || p_job_id::text || '/' || v_job.worker_profile || '/';
  if p_output_storage_path <> v_prefix || p_output_storage_path !~ '/normalized[.]mp4$'
     or p_poster_storage_path <> v_prefix || p_poster_storage_path !~ '/poster[.]webp$'
     or p_output_byte_size not between 1 and 26214400
     or p_duration_seconds <= 0 or p_duration_seconds > 30
     or p_width not between 1 and 1920 or p_height not between 1 and 1080
     or p_frame_rate <= 0 or p_frame_rate > 30 or p_has_audio is null then
    raise exception 'Invalid video derivative manifest' using errcode = '22023';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_output_storage_path;
  if not found then
    raise exception 'Normalized video object is missing' using errcode = '23503';
  end if;
  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_poster_storage_path;
  if not found then
    raise exception 'Sanitized poster object is missing' using errcode = '23503';
  end if;

  insert into kala_private.video_processing_manifests(
    job_id, listing_id, output_storage_path, poster_storage_path,
    output_byte_size, duration_seconds, width, height, frame_rate,
    has_audio, worker_profile
  ) values (
    v_job.id, v_job.listing_id, p_output_storage_path, p_poster_storage_path,
    p_output_byte_size, p_duration_seconds, p_width, p_height, p_frame_rate,
    p_has_audio, v_job.worker_profile
  )
  ;

  update kala_private.video_processing_jobs
  set state = 'ready', output_storage_path = p_output_storage_path,
      poster_storage_path = p_poster_storage_path, output_byte_size = p_output_byte_size,
      duration_seconds = p_duration_seconds, width = p_width, height = p_height,
      frame_rate = p_frame_rate, has_audio = p_has_audio,
      lease_token = null, lease_expires_at = null, worker_id = null,
      ready_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
  where id = p_job_id and state = 'processing' and lease_token = p_lease_token
    and lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Video job lease was lost during finalization' using errcode = '40001';
  end if;
  return true;
end
$finalize$;

revoke all on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.claim_video_processing_job(text,integer)
  from public, anon, authenticated;
revoke all on function public.heartbeat_video_processing_job(uuid,uuid,integer)
  from public, anon, authenticated;
revoke all on function public.retry_video_processing_job(uuid,uuid,text,boolean)
  from public, anon, authenticated;
revoke all on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean)
  from public, anon, authenticated;

grant execute on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text) to service_role;
grant execute on function public.claim_video_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_video_processing_job(uuid,uuid,integer) to service_role;
grant execute on function public.retry_video_processing_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean) to service_role;

commit;

-- Review gates before use:
-- * Run against a disposable PostgreSQL/Supabase instance with the exact core schema.
-- * Add tests for two concurrent claimers, stale-token heartbeat/retry/finalize,
--   duplicate enqueue, retry exhaustion, and atomic manifest rollback.
-- * Add Storage create-only semantics/checksum verification and cleanup reconciliation.
-- * Review the service_role-only public RPC exposure and move worker RPCs to a
--   dedicated non-exposed schema before production composition.
-- * This draft intentionally does not create buckets, deploy functions, or publish listing_media.
 or p_retryable is null then
    raise exception 'Invalid video processing error code' using errcode = '22023';
  end if;
  update kala_private.video_processing_jobs j
  set state = case when p_retryable and j.attempt_count < j.max_attempts
                   then 'retry_wait' else 'failed' end,
      available_at = case when p_retryable and j.attempt_count < j.max_attempts
        then pg_catalog.clock_timestamp()
          + pg_catalog.make_interval(secs =>
              (15 * pg_catalog.power(2::numeric, greatest(j.attempt_count - 1, 0)))::integer
              + (pg_catalog.random() * 10)::integer)
        else j.available_at end,
      lease_token = null, lease_expires_at = null, worker_id = null,
      last_error_code = p_error_code, updated_at = pg_catalog.clock_timestamp()
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token and j.lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$retry$;

-- Finalize only after the trusted adapter has uploaded immutable objects to
-- the private bucket. This creates an internal manifest; it does not publish media.
create or replace function public.finalize_video_processing_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_output_storage_path text,
  p_poster_storage_path text,
  p_output_byte_size bigint,
  p_duration_seconds numeric,
  p_width integer,
  p_height integer,
  p_frame_rate numeric,
  p_has_audio boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_job kala_private.video_processing_jobs%rowtype;
  v_rows integer;
  v_prefix text;
begin
  select j.* into v_job from kala_private.video_processing_jobs j
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token
    and j.lease_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not found then return false; end if;

  v_prefix := 'video-derived/' || p_job_id::text || '/' || v_job.worker_profile || '/';
  if p_output_storage_path <> v_prefix || p_output_storage_path !~ '/normalized[.]mp4$'
     or p_poster_storage_path <> v_prefix || p_poster_storage_path !~ '/poster[.]webp$'
     or p_output_byte_size not between 1 and 26214400
     or p_duration_seconds <= 0 or p_duration_seconds > 30
     or p_width not between 1 and 1920 or p_height not between 1 and 1080
     or p_frame_rate <= 0 or p_frame_rate > 30 or p_has_audio is null then
    raise exception 'Invalid video derivative manifest' using errcode = '22023';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_output_storage_path;
  if not found then
    raise exception 'Normalized video object is missing' using errcode = '23503';
  end if;
  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_poster_storage_path;
  if not found then
    raise exception 'Sanitized poster object is missing' using errcode = '23503';
  end if;

  insert into kala_private.video_processing_manifests(
    job_id, listing_id, output_storage_path, poster_storage_path,
    output_byte_size, duration_seconds, width, height, frame_rate,
    has_audio, worker_profile
  ) values (
    v_job.id, v_job.listing_id, p_output_storage_path, p_poster_storage_path,
    p_output_byte_size, p_duration_seconds, p_width, p_height, p_frame_rate,
    p_has_audio, v_job.worker_profile
  )
  on conflict (job_id) do nothing;

  update kala_private.video_processing_jobs
  set state = 'ready', output_storage_path = p_output_storage_path,
      poster_storage_path = p_poster_storage_path, output_byte_size = p_output_byte_size,
      duration_seconds = p_duration_seconds, width = p_width, height = p_height,
      frame_rate = p_frame_rate, has_audio = p_has_audio,
      lease_token = null, lease_expires_at = null, worker_id = null,
      ready_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
  where id = p_job_id and state = 'processing' and lease_token = p_lease_token
    and lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Video job lease was lost during finalization' using errcode = '40001';
  end if;
  return true;
end
$finalize$;

revoke all on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.claim_video_processing_job(text,integer)
  from public, anon, authenticated;
revoke all on function public.heartbeat_video_processing_job(uuid,uuid,integer)
  from public, anon, authenticated;
revoke all on function public.retry_video_processing_job(uuid,uuid,text,boolean)
  from public, anon, authenticated;
revoke all on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean)
  from public, anon, authenticated;

grant execute on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text) to service_role;
grant execute on function public.claim_video_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_video_processing_job(uuid,uuid,integer) to service_role;
grant execute on function public.retry_video_processing_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean) to service_role;

commit;

-- Review gates before use:
-- * Run against a disposable PostgreSQL/Supabase instance with the exact core schema.
-- * Add tests for two concurrent claimers, stale-token heartbeat/retry/finalize,
--   duplicate enqueue, retry exhaustion, and atomic manifest rollback.
-- * Add Storage create-only semantics/checksum verification and cleanup reconciliation.
-- * Review the service_role-only public RPC exposure and move worker RPCs to a
--   dedicated non-exposed schema before production composition.
-- * This draft intentionally does not create buckets, deploy functions, or publish listing_media.

     or p_retryable is null then
    raise exception 'Invalid video processing error code' using errcode = '22023';
  end if;
  update kala_private.video_processing_jobs j
  set state = case when p_retryable and j.attempt_count < j.max_attempts
                   then 'retry_wait' else 'failed' end,
      available_at = case when p_retryable and j.attempt_count < j.max_attempts
        then pg_catalog.clock_timestamp()
          + pg_catalog.make_interval(secs =>
              (15 * pg_catalog.power(2::numeric, greatest(j.attempt_count - 1, 0)))::integer
              + (pg_catalog.random() * 10)::integer)
        else j.available_at end,
      lease_token = null, lease_expires_at = null, worker_id = null,
      last_error_code = p_error_code, updated_at = pg_catalog.clock_timestamp()
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token and j.lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$retry$;

-- Finalize only after the trusted adapter has uploaded immutable objects to
-- the private bucket. This creates an internal manifest; it does not publish media.
create or replace function public.finalize_video_processing_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_output_storage_path text,
  p_poster_storage_path text,
  p_output_byte_size bigint,
  p_duration_seconds numeric,
  p_width integer,
  p_height integer,
  p_frame_rate numeric,
  p_has_audio boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_job kala_private.video_processing_jobs%rowtype;
  v_rows integer;
  v_prefix text;
begin
  select j.* into v_job from kala_private.video_processing_jobs j
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token
    and j.lease_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not found then return false; end if;

  v_prefix := 'video-derived/' || p_job_id::text || '/' || v_job.worker_profile || '/';
  if p_output_storage_path <> v_prefix || p_output_storage_path !~ '/normalized[.]mp4$'
     or p_poster_storage_path <> v_prefix || p_poster_storage_path !~ '/poster[.]webp$'
     or p_output_byte_size not between 1 and 26214400
     or p_duration_seconds <= 0 or p_duration_seconds > 30
     or p_width not between 1 and 1920 or p_height not between 1 and 1080
     or p_frame_rate <= 0 or p_frame_rate > 30 or p_has_audio is null then
    raise exception 'Invalid video derivative manifest' using errcode = '22023';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_output_storage_path;
  if not found then
    raise exception 'Normalized video object is missing' using errcode = '23503';
  end if;
  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_poster_storage_path;
  if not found then
    raise exception 'Sanitized poster object is missing' using errcode = '23503';
  end if;

  insert into kala_private.video_processing_manifests(
    job_id, listing_id, output_storage_path, poster_storage_path,
    output_byte_size, duration_seconds, width, height, frame_rate,
    has_audio, worker_profile
  ) values (
    v_job.id, v_job.listing_id, p_output_storage_path, p_poster_storage_path,
    p_output_byte_size, p_duration_seconds, p_width, p_height, p_frame_rate,
    p_has_audio, v_job.worker_profile
  )
  ;

  update kala_private.video_processing_jobs
  set state = 'ready', output_storage_path = p_output_storage_path,
      poster_storage_path = p_poster_storage_path, output_byte_size = p_output_byte_size,
      duration_seconds = p_duration_seconds, width = p_width, height = p_height,
      frame_rate = p_frame_rate, has_audio = p_has_audio,
      lease_token = null, lease_expires_at = null, worker_id = null,
      ready_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
  where id = p_job_id and state = 'processing' and lease_token = p_lease_token
    and lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Video job lease was lost during finalization' using errcode = '40001';
  end if;
  return true;
end
$finalize$;

revoke all on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.claim_video_processing_job(text,integer)
  from public, anon, authenticated;
revoke all on function public.heartbeat_video_processing_job(uuid,uuid,integer)
  from public, anon, authenticated;
revoke all on function public.retry_video_processing_job(uuid,uuid,text,boolean)
  from public, anon, authenticated;
revoke all on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean)
  from public, anon, authenticated;

grant execute on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text) to service_role;
grant execute on function public.claim_video_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_video_processing_job(uuid,uuid,integer) to service_role;
grant execute on function public.retry_video_processing_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean) to service_role;

commit;

-- Review gates before use:
-- * Run against a disposable PostgreSQL/Supabase instance with the exact core schema.
-- * Add tests for two concurrent claimers, stale-token heartbeat/retry/finalize,
--   duplicate enqueue, retry exhaustion, and atomic manifest rollback.
-- * Add Storage create-only semantics/checksum verification and cleanup reconciliation.
-- * Review the service_role-only public RPC exposure and move worker RPCs to a
--   dedicated non-exposed schema before production composition.
-- * This draft intentionally does not create buckets, deploy functions, or publish listing_media.
 or p_retryable is null then
    raise exception 'Invalid video processing error code' using errcode = '22023';
  end if;
  update kala_private.video_processing_jobs j
  set state = case when p_retryable and j.attempt_count < j.max_attempts
                   then 'retry_wait' else 'failed' end,
      available_at = case when p_retryable and j.attempt_count < j.max_attempts
        then pg_catalog.clock_timestamp()
          + pg_catalog.make_interval(secs =>
              (15 * pg_catalog.power(2::numeric, greatest(j.attempt_count - 1, 0)))::integer
              + (pg_catalog.random() * 10)::integer)
        else j.available_at end,
      lease_token = null, lease_expires_at = null, worker_id = null,
      last_error_code = p_error_code, updated_at = pg_catalog.clock_timestamp()
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token and j.lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$retry$;

-- Finalize only after the trusted adapter has uploaded immutable objects to
-- the private bucket. This creates an internal manifest; it does not publish media.
create or replace function public.finalize_video_processing_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_output_storage_path text,
  p_poster_storage_path text,
  p_output_byte_size bigint,
  p_duration_seconds numeric,
  p_width integer,
  p_height integer,
  p_frame_rate numeric,
  p_has_audio boolean
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $finalize$
declare
  v_job kala_private.video_processing_jobs%rowtype;
  v_rows integer;
  v_prefix text;
begin
  select j.* into v_job from kala_private.video_processing_jobs j
  where j.id = p_job_id and j.state = 'processing'
    and j.lease_token = p_lease_token
    and j.lease_expires_at > pg_catalog.clock_timestamp()
  for update;
  if not found then return false; end if;

  v_prefix := 'video-derived/' || p_job_id::text || '/' || v_job.worker_profile || '/';
  if p_output_storage_path <> v_prefix || p_output_storage_path !~ '/normalized[.]mp4$'
     or p_poster_storage_path <> v_prefix || p_poster_storage_path !~ '/poster[.]webp$'
     or p_output_byte_size not between 1 and 26214400
     or p_duration_seconds <= 0 or p_duration_seconds > 30
     or p_width not between 1 and 1920 or p_height not between 1 and 1080
     or p_frame_rate <= 0 or p_frame_rate > 30 or p_has_audio is null then
    raise exception 'Invalid video derivative manifest' using errcode = '22023';
  end if;

  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_output_storage_path;
  if not found then
    raise exception 'Normalized video object is missing' using errcode = '23503';
  end if;
  perform 1 from storage.objects o
  where o.bucket_id = 'video-derived-private' and o.name = p_poster_storage_path;
  if not found then
    raise exception 'Sanitized poster object is missing' using errcode = '23503';
  end if;

  insert into kala_private.video_processing_manifests(
    job_id, listing_id, output_storage_path, poster_storage_path,
    output_byte_size, duration_seconds, width, height, frame_rate,
    has_audio, worker_profile
  ) values (
    v_job.id, v_job.listing_id, p_output_storage_path, p_poster_storage_path,
    p_output_byte_size, p_duration_seconds, p_width, p_height, p_frame_rate,
    p_has_audio, v_job.worker_profile
  )
  on conflict (job_id) do nothing;

  update kala_private.video_processing_jobs
  set state = 'ready', output_storage_path = p_output_storage_path,
      poster_storage_path = p_poster_storage_path, output_byte_size = p_output_byte_size,
      duration_seconds = p_duration_seconds, width = p_width, height = p_height,
      frame_rate = p_frame_rate, has_audio = p_has_audio,
      lease_token = null, lease_expires_at = null, worker_id = null,
      ready_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
  where id = p_job_id and state = 'processing' and lease_token = p_lease_token
    and lease_expires_at > pg_catalog.clock_timestamp();
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Video job lease was lost during finalization' using errcode = '40001';
  end if;
  return true;
end
$finalize$;

revoke all on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.claim_video_processing_job(text,integer)
  from public, anon, authenticated;
revoke all on function public.heartbeat_video_processing_job(uuid,uuid,integer)
  from public, anon, authenticated;
revoke all on function public.retry_video_processing_job(uuid,uuid,text,boolean)
  from public, anon, authenticated;
revoke all on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean)
  from public, anon, authenticated;

grant execute on function public.enqueue_video_processing_job(uuid,uuid,uuid,text,uuid,text) to service_role;
grant execute on function public.claim_video_processing_job(text,integer) to service_role;
grant execute on function public.heartbeat_video_processing_job(uuid,uuid,integer) to service_role;
grant execute on function public.retry_video_processing_job(uuid,uuid,text,boolean) to service_role;
grant execute on function public.finalize_video_processing_job(uuid,uuid,text,text,bigint,numeric,integer,integer,numeric,boolean) to service_role;

commit;

-- Review gates before use:
-- * Run against a disposable PostgreSQL/Supabase instance with the exact core schema.
-- * Add tests for two concurrent claimers, stale-token heartbeat/retry/finalize,
--   duplicate enqueue, retry exhaustion, and atomic manifest rollback.
-- * Add Storage create-only semantics/checksum verification and cleanup reconciliation.
-- * Review the service_role-only public RPC exposure and move worker RPCs to a
--   dedicated non-exposed schema before production composition.
-- * This draft intentionally does not create buckets, deploy functions, or publish listing_media.
