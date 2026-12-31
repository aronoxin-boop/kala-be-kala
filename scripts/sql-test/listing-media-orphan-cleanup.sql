\set ON_ERROR_STOP on

-- Run after UUID reservation/finalization and cleanup migrations.
-- Uses a disposable Storage metadata fixture; production worker uses Storage API.

insert into kala_private.listing_media_upload_reservations(
  id, owner_id, listing_id, storage_path, mime_type, expected_byte_size,
  state, created_at, expires_at
) values (
  '66666666-6666-4666-8666-666666666666',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '33333333-3333-4333-8333-333333333333',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/77777777-7777-4777-8777-777777777777.jpg',
  'image/jpeg', 2048, 'reserved', now()-interval '2 hours', now()-interval '1 hour'
);

insert into storage.objects(bucket_id, name, owner_id)
values (
  'listing-media',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/77777777-7777-4777-8777-777777777777.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

DO $block$
BEGIN
  IF has_function_privilege('anon', 'public.claim_listing_media_upload_orphans(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_listing_media_upload_orphans(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.release_listing_media_upload_orphan(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.complete_listing_media_upload_orphan(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Client roles can execute privileged orphan cleanup RPCs';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.claim_listing_media_upload_orphans(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.release_listing_media_upload_orphan(uuid, uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.complete_listing_media_upload_orphan(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Service role is missing orphan cleanup RPC privileges';
  END IF;
  IF has_table_privilege('anon', 'kala_private.listing_media_upload_reservations', 'SELECT')
     OR has_table_privilege('authenticated', 'kala_private.listing_media_upload_reservations', 'SELECT') THEN
    RAISE EXCEPTION 'Client roles can read private media reservation records';
  END IF;
END $block$;

DO $block$
DECLARE
  v_claim record;
  v_reclaimed record;
  v_completed boolean;
  v_failed boolean := false;
BEGIN
  SELECT * INTO v_claim
  FROM public.claim_listing_media_upload_orphans(30)
  WHERE reservation_id='66666666-6666-4666-8666-666666666666';
  IF v_claim.reservation_id IS NULL OR v_claim.attempt <> 1 THEN
    RAISE EXCEPTION 'Expired reservation was not claimed for cleanup';
  END IF;
  IF (SELECT state FROM kala_private.listing_media_upload_reservations
      WHERE id=v_claim.reservation_id) <> 'expired' THEN
    RAISE EXCEPTION 'Expired reservation state was not updated';
  END IF;

  -- Simulate a transient Storage API failure and release the lease.
  IF public.release_listing_media_upload_orphan(v_claim.reservation_id, v_claim.lease_token) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cleanup lease could not be released';
  END IF;
  SELECT * INTO v_reclaimed
  FROM public.claim_listing_media_upload_orphans(30)
  WHERE reservation_id=v_claim.reservation_id;
  IF v_reclaimed.reservation_id IS NULL OR v_reclaimed.attempt <> 2
     OR v_reclaimed.lease_token IS NULL OR v_reclaimed.lease_token = v_claim.lease_token THEN
    RAISE EXCEPTION 'Released orphan was not safely reclaimed with a fresh fencing token';
  END IF;
  IF public.release_listing_media_upload_orphan(v_claim.reservation_id, v_claim.lease_token) IS DISTINCT FROM false
     OR public.complete_listing_media_upload_orphan(v_claim.reservation_id, v_claim.lease_token) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Stale cleanup worker was allowed to release or complete a newer lease';
  END IF;

  -- Simulate successful Storage API removal; worker calls Storage API, never SQL DELETE.
  DELETE FROM storage.objects
  WHERE bucket_id='listing-media' AND name=v_reclaimed.storage_path;
  v_completed := public.complete_listing_media_upload_orphan(v_reclaimed.reservation_id, v_reclaimed.lease_token);
  IF v_completed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cleanup completion was not recorded';
  END IF;
  IF (SELECT cleanup_state FROM kala_private.listing_media_upload_reservations
      WHERE id=v_claim.reservation_id) <> 'done' THEN
    RAISE EXCEPTION 'Orphan reservation was not marked done';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects
      WHERE bucket_id='listing-media' AND name=v_claim.storage_path) THEN
    RAISE EXCEPTION 'Storage object fixture remains after simulated cleanup';
  END IF;

  BEGIN
    PERFORM * FROM public.claim_listing_media_upload_orphans(31);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Cleanup batch limit was not enforced';
  END IF;
END $block$;

DO $block$
DECLARE
  v_claim record;
  i integer;
BEGIN
  INSERT INTO kala_private.listing_media_upload_reservations(
    id, owner_id, listing_id, storage_path, mime_type, expected_byte_size,
    state, created_at, expires_at
  ) VALUES (
    '88888888-8888-4888-8888-888888888888',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/99999999-9999-4999-8999-999999999999.webp',
    'image/webp', 2048, 'reserved', now()-interval '2 hours', now()-interval '1 hour'
  );

  FOR i IN 1..19 LOOP
    SELECT * INTO v_claim
    FROM public.claim_listing_media_upload_orphans(30)
    WHERE reservation_id='88888888-8888-4888-8888-888888888888';
    IF v_claim.reservation_id IS NULL OR v_claim.attempt <> i THEN
      RAISE EXCEPTION 'Cleanup retry % was not claimed in order', i;
    END IF;
    IF public.release_listing_media_upload_orphan(v_claim.reservation_id, v_claim.lease_token) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Cleanup retry % could not be released', i;
    END IF;
  END LOOP;

  SELECT * INTO v_claim
  FROM public.claim_listing_media_upload_orphans(30)
  WHERE reservation_id='88888888-8888-4888-8888-888888888888';
  IF v_claim.reservation_id IS NULL OR v_claim.attempt <> 20 THEN
    RAISE EXCEPTION 'Final cleanup lease was not claimed at retry ceiling';
  END IF;

  -- Simulate a worker crash after taking its final lease.
  UPDATE kala_private.listing_media_upload_reservations
  SET cleanup_claimed_at=now()-interval '11 minutes'
  WHERE id=v_claim.reservation_id;
  PERFORM * FROM public.claim_listing_media_upload_orphans(30);

  IF (SELECT cleanup_state FROM kala_private.listing_media_upload_reservations
      WHERE id='88888888-8888-4888-8888-888888888888') <> 'dead' THEN
    RAISE EXCEPTION 'An abandoned final lease was not quarantined';
  END IF;
END $block$;

\echo 'UUID listing media orphan cleanup tests passed.'
