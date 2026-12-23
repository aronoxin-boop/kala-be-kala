\set ON_ERROR_STOP on

-- Safe UUID media deletion RPC tests. Run after 20261223000500...

DO $$
DECLARE
  v_path text;
  v_failed boolean := false;
  v_allowed boolean;
  i integer;
  v_deleted boolean;
  v_media_id uuid;
BEGIN
  FOR i IN 1..10 LOOP
    v_allowed := public.consume_listing_media_delete_quota('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    IF v_allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Delete quota denied request % before the limit', i;
    END IF;
  END LOOP;
  v_allowed := public.consume_listing_media_delete_quota('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  IF v_allowed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Delete quota did not deny request above the limit';
  END IF;

  SELECT storage_path, id INTO v_path, v_media_id
  FROM public.listing_media
  WHERE listing_id='33333333-3333-4333-8333-333333333333'
  LIMIT 1;
  IF v_path IS NULL OR v_media_id IS NULL THEN
    RAISE EXCEPTION 'Expected finalized listing media fixture';
  END IF;

  BEGIN
    PERFORM public.claim_listing_media_delete(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      v_media_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Non-owner unexpectedly claimed media deletion'; END IF;

  v_path := public.claim_listing_media_delete(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_media_id
  );
  IF v_path IS NULL THEN RAISE EXCEPTION 'Owner could not claim media deletion'; END IF;

  IF (SELECT deletion_state FROM public.listing_media WHERE storage_path=v_path) <> 'deleting' THEN
    RAISE EXCEPTION 'Media was not marked deleting before Storage removal';
  END IF;

  -- Simulate successful Storage API removal; SQL never deletes Storage objects itself.
  DELETE FROM storage.objects WHERE bucket_id='listing-media' AND name=v_path;

  -- Simulate a lost HTTP response after Storage succeeded. A retry must
  -- reclaim the same deleting row and allow metadata finalization.
  IF public.claim_listing_media_delete(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', v_media_id
  ) IS DISTINCT FROM v_path THEN
    RAISE EXCEPTION 'Deletion retry could not reconcile an already-absent Storage object';
  END IF;

  v_deleted := public.finish_listing_media_delete(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    v_media_id
  );
  IF v_deleted IS DISTINCT FROM true THEN RAISE EXCEPTION 'Metadata finalization failed'; END IF;
  IF EXISTS (SELECT 1 FROM public.listing_media WHERE storage_path=v_path) THEN
    RAISE EXCEPTION 'Deleted media metadata remains';
  END IF;
END $$;

\echo 'Safe UUID listing media deletion tests passed.'
