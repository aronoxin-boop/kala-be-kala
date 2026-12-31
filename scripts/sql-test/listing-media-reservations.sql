\set ON_ERROR_STOP on

-- Integration checks for UUID reservation/finalization RPCs.
-- Run after listing-media-schema.sql and 20261223000200...sql.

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
  v_path text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/33333333-3333-4333-8333-333333333333/55555555-5555-4555-8555-555555555555.jpg';
  v_reservation uuid;
  v_media_id uuid;
  v_retry_id uuid;
  v_failed boolean := false;
BEGIN
  v_reservation := public.reserve_listing_media_upload(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_path, 'image/jpeg', 2048
  );
  IF v_reservation IS NULL THEN
    RAISE EXCEPTION 'Reservation RPC did not return an ID';
  END IF;

  BEGIN
    PERFORM public.reserve_listing_media_upload(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '33333333-3333-4333-8333-333333333333',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/33333333-3333-4333-8333-333333333333/66666666-6666-4666-8666-666666666666.jpg',
      'image/jpeg', 2048
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Reservation for another owner was unexpectedly accepted';
  END IF;

  INSERT INTO storage.objects(bucket_id, name, owner_id)
  VALUES ('listing-media', v_path, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

  v_media_id := public.finalize_listing_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_path, 'image/jpeg', 2048, 1984, 0::smallint
  );
  IF v_media_id IS NULL THEN
    RAISE EXCEPTION 'Finalization RPC did not return a media ID';
  END IF;
  IF (SELECT byte_size FROM public.listing_media WHERE id=v_media_id) <> 1984 THEN
    RAISE EXCEPTION 'Finalized metadata did not store the sanitized output byte size';
  END IF;

  BEGIN
    PERFORM public.finalize_listing_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      '33333333-3333-4333-8333-333333333333',
      v_path, 'image/jpeg', 2047, 1984, 0::smallint
    );
    RAISE EXCEPTION 'Finalization accepted a source size different from the reservation';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  v_retry_id := public.finalize_listing_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    v_path, 'image/jpeg', 2048, 1984, 0::smallint
  );
  IF v_retry_id <> v_media_id THEN
    RAISE EXCEPTION 'Finalization retry was not idempotent';
  END IF;

  IF (SELECT state FROM kala_private.listing_media_upload_reservations
      WHERE id=v_reservation) <> 'consumed' THEN
    RAISE EXCEPTION 'Reservation was not consumed after finalization';
  END IF;
  IF (SELECT count(*) FROM public.listing_media
      WHERE listing_id='33333333-3333-4333-8333-333333333333') <> 1 THEN
    RAISE EXCEPTION 'Finalization created duplicate or missing metadata';
  END IF;
END $$;

\echo 'UUID listing media reservation/finalization tests passed.'


DO $$
DECLARE
  v_allowed boolean;
  i integer;
BEGIN
  FOR i IN 1..10 LOOP
    v_allowed := public.consume_listing_media_finalize_quota(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
    IF v_allowed IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Finalize quota denied request % before the limit', i;
    END IF;
  END LOOP;
  v_allowed := public.consume_listing_media_finalize_quota(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );
  IF v_allowed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Finalize quota did not deny request above the limit';
  END IF;
END $$;

\echo 'UUID listing media finalization quota tests passed.'
