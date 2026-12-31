\set ON_ERROR_STOP on
do $$
declare
  v_claim record;
  v_reclaimed record;
  v_old_token uuid;
  v_i integer;
  v_failed boolean := false;
begin
  -- Reclaim an expired lease with a new fencing token.
  select * into v_claim from kala_private.claim_video_processing_job('lease-owner',180);
  if v_claim.job_id is null or v_claim.attempt <> 1 then
    raise exception 'Expected first lease-recovery job claim';
  end if;
  v_old_token := v_claim.lease_token;
  update kala_private.video_processing_jobs
  set lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
  where id = v_claim.job_id;
  select * into v_reclaimed from kala_private.claim_video_processing_job('lease-reclaimer',180);
  if v_reclaimed.job_id is distinct from v_claim.job_id
     or v_reclaimed.attempt <> 2
     or v_reclaimed.lease_token is null
     or v_reclaimed.lease_token = v_old_token then
    raise exception 'Expired lease was not reclaimed with a new fencing token';
  end if;
  if kala_private.heartbeat_video_processing_job(v_reclaimed.job_id,v_old_token,180) then
    raise exception 'Expired worker token remained valid after lease reclamation';
  end if;
  if not kala_private.retry_video_processing_job(v_reclaimed.job_id,v_reclaimed.lease_token,'STOP_TEST',false) then
    raise exception 'Could not close lease-recovery fixture';
  end if;

  -- Repeated expired leases must exhaust attempts and become failed.
  for v_i in 1..5 loop
    select * into v_claim from kala_private.claim_video_processing_job('exhaustion-worker-'||v_i,180);
    if v_claim.job_id is null or v_claim.attempt <> v_i then
      raise exception 'Unexpected attempt % while testing retry exhaustion',v_i;
    end if;
    update kala_private.video_processing_jobs
    set lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
    where id = v_claim.job_id;
  end loop;

  select * into v_claim from kala_private.claim_video_processing_job('after-exhaustion',180);
  if v_claim.job_id is not null then
    raise exception 'Exhausted job was incorrectly claimed again';
  end if;
  select exists(
    select 1 from kala_private.video_processing_jobs
    where idempotency_key='99999999-9999-4999-8999-999999999997'
      and state='failed' and attempt_count=5
      and last_error_code='ATTEMPTS_EXHAUSTED'
  ) into v_failed;
  if not v_failed then
    raise exception 'Expired job did not transition to failed at max attempts';
  end if;
end $$;
\echo 'Video lease recovery and retry exhaustion tests passed.'
