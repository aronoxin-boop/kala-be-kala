\set ON_ERROR_STOP on

-- Integration checks for UUID reservation/finalization with immutable derivatives.
-- Run after the immutable image finalization draft.

insert into public.listings(
 id, owner_id, category_id, title, offered_item, description,
 province_name, city_name, status
)
select
 '33333333-3333-4333-8333-333333333333',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 c.id, 'Second draft listing', 'Test item', 'Reservation RPC test',
 'خوزستان', 'مسجدسلیمان', 'draft'
from public.categories c where c.slug='other'
on conflict (id) do nothing;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('listing-media','listing-media',false,52428800,
  ARRAY['image/jpeg','image/png','image/webp','video/mp4','video/webm'])
on conflict (id) do nothing;

DO $$
DECLARE
  v_source text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/55555555-5555-4555-8555-555555555555.jpg';
  v_processed text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/66666666-6666-4666-8666-666666666666.jpg';
  v_reservation uuid;
  v_media_id uuid;
  v_retry_id uuid;
  v_failed boolean := false;
  v_hash text := repeat('a', 64);
BEGIN
  v_reservation := public.reserve_listing_media_upload(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_source, v_processed, 'image/jpeg', 2048
  );
  IF v_reservation IS NULL THEN RAISE EXCEPTION 'Reservation RPC did not return an ID'; END IF;

  BEGIN
    PERFORM public.reserve_listing_media_upload(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '33333333-3333-4333-8333-333333333333',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/33333333-3333-4333-8333-333333333333/77777777-7777-4777-8777-777777777777.jpg',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/33333333-3333-4333-8333-333333333333/88888888-8888-4888-8888-888888888888.jpg',
      'image/jpeg', 2048
    );
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Reservation for another owner was unexpectedly accepted'; END IF;

  INSERT INTO storage.objects(bucket_id, name, owner_id, metadata)
  VALUES
    ('listing-media', v_source, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{"size":"2048"}'::jsonb),
    ('listing-media', v_processed, null, '{"size":"1984"}'::jsonb);

  v_media_id := public.finalize_listing_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_source, v_processed, 'image/jpeg', 2048, 1984, v_hash, 0::smallint
  );
  IF v_media_id IS NULL THEN RAISE EXCEPTION 'Finalization RPC did not return a media ID'; END IF;
  IF (SELECT byte_size FROM public.listing_media WHERE id=v_media_id) <> 1984 THEN
    RAISE EXCEPTION 'Finalized metadata did not store processed byte size';
  END IF;
  IF (SELECT storage_path FROM public.listing_media WHERE id=v_media_id) <> v_processed THEN
    RAISE EXCEPTION 'Canonical media path does not point to the processed derivative';
  END IF;

  v_retry_id := public.finalize_listing_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_source, v_processed, 'image/jpeg', 2048, 1984, v_hash, 0::smallint
  );
  IF v_retry_id <> v_media_id THEN RAISE EXCEPTION 'Finalization retry was not idempotent'; END IF;

  BEGIN
    PERFORM public.finalize_listing_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      '33333333-3333-4333-8333-333333333333',
      v_source, v_processed, 'image/jpeg', 2048, 1984, repeat('b',64), 0::smallint
    );
    RAISE EXCEPTION 'Conflicting derivative hash was unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
           WHEN check_violation THEN NULL;
           WHEN insufficient_privilege THEN NULL;
           WHEN raise_exception THEN
             IF SQLERRM = 'Conflicting derivative hash was unexpectedly accepted' THEN RAISE; END IF;
  END;

  IF (SELECT state FROM kala_private.listing_media_upload_reservations WHERE id=v_reservation) <> 'consumed' THEN
    RAISE EXCEPTION 'Reservation was not consumed after finalization';
  END IF;
  IF (SELECT count(*) FROM public.listing_media WHERE listing_id='33333333-3333-4333-8333-333333333333') <> 1 THEN
    RAISE EXCEPTION 'Finalization created duplicate or missing metadata';
  END IF;
  IF (SELECT processed_sha256 FROM kala_private.listing_media_upload_reservations WHERE id=v_reservation) <> v_hash THEN
    RAISE EXCEPTION 'Processed manifest hash was not persisted';
  END IF;
END $$;

\echo 'Immutable UUID listing media reservation/finalization tests passed.'
