\set ON_ERROR_STOP on

-- Isolated PostgreSQL tests for the canonical UUID listing_media schema.
-- Run after phase1_core_schema.sql and 20261223000100_create_listing_media.sql.

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
on conflict do nothing;

insert into public.profiles(id, display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Owner A'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Owner B')
on conflict (id) do nothing;

insert into public.listings(
 id, owner_id, category_id, title, offered_item, description,
 province_name, city_name, status
)
select
 '11111111-1111-4111-8111-111111111111',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 c.id, 'Draft listing A', 'Item A', 'Test listing',
 'خوزستان', 'مسجدسلیمان', 'draft'
from public.categories c where c.slug='other'
on conflict (id) do nothing;

insert into public.listings(
 id, owner_id, category_id, title, offered_item, description,
 province_name, city_name, status, published_at
)
select
 '22222222-2222-4222-8222-222222222222',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
 c.id, 'Active listing B', 'Item B', 'Test active listing',
 'خوزستان', 'اهواز', 'active', now()
from public.categories c where c.slug='other'
on conflict (id) do nothing;

-- Create media for Owner B while the listing is still a draft, then publish it.
UPDATE public.listings
SET status='draft', published_at=NULL
WHERE id='22222222-2222-4222-8222-222222222222';

INSERT INTO public.listing_media(listing_id, storage_path, mime_type, byte_size, sort_order)
VALUES (
  '22222222-2222-4222-8222-222222222222',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/22222222-2222-4222-8222-222222222222/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp',
  'image/webp', 1024, 0
);

UPDATE public.listings
SET status='active', published_at=now()
WHERE id='22222222-2222-4222-8222-222222222222';

DO $block$
DECLARE
  i integer;
  v_path text;
  v_failed boolean := false;
BEGIN
  FOR i IN 1..8 LOOP
    v_path := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/' ||
      lpad(to_hex(i), 8, '0') || '-1111-4111-8111-111111111111.jpg';
    INSERT INTO public.listing_media(listing_id, storage_path, mime_type, byte_size, sort_order)
    VALUES ('11111111-1111-4111-8111-111111111111', v_path, 'image/jpeg', 1024, i-1);
  END LOOP;

  BEGIN
    INSERT INTO public.listing_media(
      listing_id, storage_path, mime_type, byte_size, sort_order
    ) VALUES (
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/99999999-1111-4111-8111-111111111111.jpg',
      'image/jpeg', 1024, 7
    );
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'A ninth media file was unexpectedly accepted';
  END IF;
  IF (SELECT count(*) FROM public.listing_media
      WHERE listing_id='11111111-1111-4111-8111-111111111111') <> 8 THEN
    RAISE EXCEPTION 'Listing media cap did not remain exactly eight';
  END IF;
END $block$;

DO $block$
DECLARE
  v_failed boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.listing_media(
      listing_id, storage_path, mime_type, byte_size
    ) VALUES (
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/11111111-1111-4111-8111-111111111111/33333333-1111-4111-8111-111111111111.jpg',
      'image/jpeg', 1024
    );
  EXCEPTION WHEN invalid_parameter_value THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'A media path for a different owner was unexpectedly accepted';
  END IF;
END $block$;

DO $block$
DECLARE
  v_failed boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.listing_media(
      listing_id, storage_path, mime_type, byte_size
    ) VALUES (
      '22222222-2222-4222-8222-222222222222',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/22222222-2222-4222-8222-222222222222/44444444-1111-4111-8111-111111111111.jpg',
      'image/jpeg', 1024
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Media for a published listing was unexpectedly accepted';
  END IF;
END $block$;

DO $block$
BEGIN
  IF has_table_privilege('anon', 'public.listing_media', 'INSERT')
     OR has_table_privilege('authenticated', 'public.listing_media', 'INSERT')
     OR has_table_privilege('authenticated', 'public.listing_media', 'DELETE') THEN
    RAISE EXCEPTION 'Client roles have unexpected write privileges on listing_media';
  END IF;
  IF has_column_privilege('anon', 'public.listing_media', 'storage_path', 'SELECT')
     OR has_column_privilege('authenticated', 'public.listing_media', 'storage_path', 'SELECT') THEN
    RAISE EXCEPTION 'Private Storage path is exposed to client roles';
  END IF;
  IF NOT has_column_privilege('anon', 'public.listing_media', 'mime_type', 'SELECT') THEN
    RAISE EXCEPTION 'Public display metadata is not readable';
  END IF;
END $block$;

-- Exercise metadata RLS as each client role, not just table ACLs.
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub','',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Anonymous users must see exactly one published listing media row; saw %', v_count; END IF;
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='11111111-1111-4111-8111-111111111111';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Anonymous users must not see draft listing media'; END IF;
END $block$;
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='11111111-1111-4111-8111-111111111111';
  IF v_count <> 8 THEN RAISE EXCEPTION 'Owner A must see all eight of their draft media rows; saw %', v_count; END IF;
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Owner A must see published media from listing B'; END IF;
END $block$;
RESET ROLE;

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='11111111-1111-4111-8111-111111111111';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Owner B must not see Owner A draft media'; END IF;
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Owner B must see their published media'; END IF;
END $block$;
RESET ROLE;

-- Anonymous Auth uses the authenticated database role but must not read owner-only draft metadata.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":true}',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='11111111-1111-4111-8111-111111111111';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Anonymous Auth unexpectedly read owner draft media metadata'; END IF;
END $block$;
RESET ROLE;


-- Public media visibility must follow every listing publication lifecycle state.
-- Owner access remains available for their own media while a listing is paused,
-- deleted, or expired; anonymous access must be revoked immediately.
UPDATE public.listings
SET status='paused'
WHERE id='22222222-2222-4222-8222-222222222222';
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub','',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Paused listing media must not be public'; END IF;
END $block$;
RESET ROLE;

UPDATE public.listings
SET status='active', deleted_at=now()
WHERE id='22222222-2222-4222-8222-222222222222';
SET ROLE anon;
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Deleted listing media must not be public'; END IF;
END $block$;
RESET ROLE;

UPDATE public.listings
SET deleted_at=NULL, expires_at=now() - interval '1 second'
WHERE id='22222222-2222-4222-8222-222222222222';
SET ROLE anon;
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Expired listing media must not be public'; END IF;
END $block$;
RESET ROLE;

-- Reactivation/unpause with no deletion and a future expiry restores visibility.
UPDATE public.listings
SET status='active', deleted_at=NULL, expires_at=now() + interval '1 day'
WHERE id='22222222-2222-4222-8222-222222222222';
SET ROLE anon;
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Reactivated listing media should be public'; END IF;
END $block$;
RESET ROLE;

-- Owner B retains private management visibility through pause/delete/expiry.
UPDATE public.listings
SET status='paused', deleted_at=now(), expires_at=now() - interval '1 second'
WHERE id='22222222-2222-4222-8222-222222222222';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
SELECT set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
DO $block$
DECLARE v_count integer;
BEGIN
  SELECT count(id) INTO v_count FROM public.listing_media
  WHERE listing_id='22222222-2222-4222-8222-222222222222';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Owner must retain access to their hidden listing media'; END IF;
END $block$;
RESET ROLE;

\echo 'Canonical UUID listing media tests passed.'
