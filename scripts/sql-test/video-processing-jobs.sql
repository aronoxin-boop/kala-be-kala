\set ON_ERROR_STOP on
-- Isolated PostgreSQL integration tests for the durable video-processing queue.
-- Requires phase1_core_schema, listing_media, and upload reservation drafts.

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict do nothing;

insert into public.profiles(id,display_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Video Queue Test')
on conflict (id) do nothing;

insert into public.listings(
 id, owner_id, category_id, title, offered_item, description,
 province_name, city_name, status
)
select
 '12121212-1212-4212-8212-121212121212',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 c.id, 'Video queue test listing', 'Test item', 'Queue lifecycle integration test',
 'خوزستان', 'مسجدسلیمان', 'draft'
from public.categories c where c.slug='other'
on conflict (id) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('video-derived-private','video-derived-private',false,26214400,
  array['video/mp4','image/webp'])
on conflict (id) do nothing;

insert into storage.objects(bucket_id,name,owner_id)
values (
 'listing-media',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
)
on conflict do nothing;

insert into public.listing_media(listing_id,storage_path,mime_type,byte_size,sort_order)
values (
 '12121212-1212-4212-8212-121212121212',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
 'video/mp4',4096,0
)
on conflict (storage_path) do nothing;

do $$
declare
  v_job uuid;
  v_same_job uuid;
  v_claim record;
  v_retry_claim record;
  v_output text;
  v_poster text;
  v_ok boolean;
  v_rejected boolean := false;
begin
  v_job := kala_private.enqueue_video_processing_job(
    '66666666-6666-4666-8666-666666666666',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '12121212-1212-4212-8212-121212121212',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
    '77777777-7777-4777-8777-777777777777'
  );
  v_same_job := kala_private.enqueue_video_processing_job(
    '66666666-6666-4666-8666-666666666666',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '12121212-1212-4212-8212-121212121212',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
    '77777777-7777-4777-8777-777777777777'
  );
  if v_job is distinct from v_same_job then
    raise exception 'Duplicate enqueue did not return the original job';
  end if;

  begin
    perform kala_private.enqueue_video_processing_job(
      '88888888-8888-4888-8888-888888888888',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      '12121212-1212-4212-8212-121212121212',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12121212-1212-4212-8212-121212121212/55555555-5555-4555-8555-555555555555.mp4',
      '77777777-7777-4777-8777-777777777777'
    );
  exception when unique_violation then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Conflicting idempotency key was not rejected';
  end if;

  select * into v_claim from kala_private.claim_video_processing_job('worker-test',180);
  if v_claim.job_id is distinct from v_job or v_claim.lease_token is null
     or v_claim.attempt <> 1 then
    raise exception 'First atomic claim returned unexpected job data';
  end if;

  v_ok := kala_private.heartbeat_video_processing_job(v_job,v_claim.lease_token,180);
  if v_ok is distinct from true then
    raise exception 'Valid lease heartbeat failed';
  end if;

  v_ok := kala_private.retry_video_processing_job(v_job,v_claim.lease_token,'TEMPORARY_IO',true);
  if v_ok is distinct from true then
    raise exception 'Valid retry transition failed';
  end if;

  v_ok := kala_private.heartbeat_video_processing_job(v_job,v_claim.lease_token,180);
  if v_ok is distinct from false then
    raise exception 'Stale lease token unexpectedly renewed a job';
  end if;

  update kala_private.video_processing_jobs
  set available_at = pg_catalog.clock_timestamp() - interval '1 second'
  where id = v_job and state = 'retry_wait';

  select * into v_retry_claim from kala_private.claim_video_processing_job('worker-test-2',180);
  if v_retry_claim.job_id is distinct from v_job
     or v_retry_claim.lease_token is null
     or v_retry_claim.lease_token = v_claim.lease_token
     or v_retry_claim.attempt <> 2 then
    raise exception 'Retry claim did not issue a fresh fencing token';
  end if;

  v_ok := kala_private.retry_video_processing_job(v_job,v_claim.lease_token,'STALE_WORKER',true);
  if v_ok is distinct from false then
    raise exception 'Stale worker unexpectedly changed the retried job';
  end if;

  v_output := 'video-derived/' || v_job::text || '/kbb-h264-aac-v1/normalized.mp4';
  v_poster := 'video-derived/' || v_job::text || '/kbb-h264-aac-v1/poster.webp';

  insert into storage.objects(bucket_id,name,owner_id)
  values ('video-derived-private',v_output,'service-worker'),
         ('video-derived-private',v_poster,'service-worker');

  v_rejected := false;
  begin
    perform kala_private.finalize_video_processing_job(
      v_job,v_retry_claim.lease_token,'video-derived/wrong/normalized.mp4',v_poster,
      1048576,repeat('a',64),repeat('b',64),12.5,1280,720,30,true
    );
  exception when invalid_parameter_value then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Out-of-scope derivative path was not rejected';
  end if;

  v_rejected := false;
  begin
    perform kala_private.finalize_video_processing_job(
      v_job,v_retry_claim.lease_token,v_output,v_poster,
      1048576,'not-a-sha256',repeat('b',64),12.5,1280,720,30,true
    );
  exception when invalid_parameter_value then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Malformed derivative checksum was not rejected'; end if;

  v_ok := kala_private.finalize_video_processing_job(
    v_job,v_retry_claim.lease_token,v_output,v_poster,
    1048576,repeat('a',64),repeat('b',64),12.5,1280,720,30,true
  );
  if v_ok is distinct from true then
    raise exception 'Valid video finalization failed';
  end if;
  if (select output_sha256 from kala_private.video_processing_manifests where job_id=v_job) <> repeat('a',64)
     or (select poster_sha256 from kala_private.video_processing_manifests where job_id=v_job) <> repeat('b',64) then
    raise exception 'Derivative checksums were not persisted to the manifest';
  end if;

  if (select state from kala_private.video_processing_jobs where id=v_job) <> 'ready'
     or (select count(*) from kala_private.video_processing_manifests where job_id=v_job) <> 1 then
    raise exception 'Ready state and manifest were not committed atomically';
  end if;

  v_ok := kala_private.finalize_video_processing_job(
    v_job,v_retry_claim.lease_token,v_output,v_poster,
    1048576,repeat('a',64),repeat('b',64),12.5,1280,720,30,true
  );
  if v_ok is distinct from false then
    raise exception 'Stale finalization unexpectedly succeeded';
  end if;

  v_rejected := false;
  begin
    perform kala_private.retry_video_processing_job(v_job,v_retry_claim.lease_token,'bad code',true);
  exception when invalid_parameter_value then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Malformed error code was not rejected';
  end if;
end $$;

\echo 'Video processing job lifecycle tests passed.'
