\set ON_ERROR_STOP on

-- Idempotent reserve retry contract. Run after the reservation/finalization drafts
-- and the immutable media finalization draft.

DO $$
DECLARE
  v_owner uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_listing uuid := '33333333-3333-4333-8333-333333333333';
  v_key uuid := '99999999-9999-4999-8999-999999999999';
  v_first record;
  v_retry record;
  v_other_key record;
  v_processed_path text;
  v_media_id uuid;
  v_after_final record;
  v_hash text := repeat('c', 64);
  v_failed boolean := false;
BEGIN
  select * into v_first from public.reserve_listing_media_upload_idempotent(
    v_owner, v_listing, v_key, 'image/jpeg', 2048
  );
  select * into v_retry from public.reserve_listing_media_upload_idempotent(
    v_owner, v_listing, v_key, 'image/jpeg', 2048
  );
  IF v_first.reservation_id <> v_retry.reservation_id
     OR v_first.storage_path <> v_retry.storage_path
     OR v_first.reservation_status <> 'reserved' THEN
    RAISE EXCEPTION 'Repeated reserve did not return the same reservation and path';
  END IF;

  BEGIN
    PERFORM * FROM public.reserve_listing_media_upload_idempotent(
      v_owner, v_listing, v_key, 'image/png', 2048
    );
  EXCEPTION WHEN invalid_parameter_value THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Request key accepted conflicting MIME metadata'; END IF;

  v_failed := false;
  BEGIN
    PERFORM * FROM public.reserve_listing_media_upload_idempotent(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', v_listing, v_key, 'image/jpeg', 2048
    );
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Cross-owner reservation unexpectedly succeeded'; END IF;

  select * into v_other_key from public.reserve_listing_media_upload_idempotent(
    v_owner, v_listing, '88888888-8888-4888-8888-888888888888',
    'image/jpeg', 2048
  );
  IF v_other_key.reservation_id = v_first.reservation_id THEN
    RAISE EXCEPTION 'Distinct client request keys reused one reservation';
  END IF;

  SELECT r.processed_storage_path INTO v_processed_path
  FROM kala_private.listing_media_upload_reservations r
  WHERE r.id = v_first.reservation_id;
  IF v_processed_path IS NULL OR v_processed_path = v_first.storage_path THEN
    RAISE EXCEPTION 'Server did not reserve an independent derivative path';
  END IF;

  INSERT INTO storage.objects(bucket_id, name, owner_id, metadata)
  VALUES
    ('listing-media', v_first.storage_path, v_owner::text, '{"size":"2048"}'::jsonb),
    ('listing-media', v_processed_path, null, '{"size":"1984"}'::jsonb);

  v_media_id := public.finalize_listing_media(
    v_owner, v_listing, v_first.storage_path, v_processed_path,
    'image/jpeg', 2048, 1984, v_hash, 0::smallint
  );
  IF v_media_id IS NULL THEN RAISE EXCEPTION 'Finalization did not return a media ID'; END IF;

  select * into v_after_final from public.reserve_listing_media_upload_idempotent(
    v_owner, v_listing, v_key, 'image/jpeg', 2048
  );
  IF v_after_final.reservation_status <> 'finalized'
     OR v_after_final.reservation_id <> v_first.reservation_id
     OR v_after_final.media_id <> v_media_id THEN
    RAISE EXCEPTION 'Consumed reservation retry did not return the canonical media ID';
  END IF;

  UPDATE kala_private.listing_media_upload_reservations
  SET created_at = clock_timestamp() - interval '1 hour',
      expires_at = clock_timestamp() - interval '1 second'
  WHERE id = v_other_key.reservation_id;
  select * into v_retry from public.reserve_listing_media_upload_idempotent(
    v_owner, v_listing, '88888888-8888-4888-8888-888888888888',
    'image/jpeg', 2048
  );
  IF v_retry.reservation_status <> 'expired'
     OR v_retry.reservation_id <> v_other_key.reservation_id THEN
    RAISE EXCEPTION 'Expired request key did not fail closed with the same reservation';
  END IF;
END $$;

\echo 'Idempotent listing media reservation tests passed.'
