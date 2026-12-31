\set ON_ERROR_STOP on

-- RLS behavior for private UUID listing-media Storage objects.
-- Run after listing-media-schema.sql, 20261223000200 reservations, and 20261223000400 Storage policies.

grant select, insert, delete on storage.objects to authenticated;

insert into storage.objects(bucket_id, name, owner_id)
values (
 'listing-media',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/22222222-2222-4222-8222-222222222222/77777777-7777-4777-8777-777777777777.jpg',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
);

-- Use a separate draft with free media capacity; the schema test fills listing A to its 8-file limit.
insert into public.listings(
 id, owner_id, category_id, title, offered_item, description,
 province_name, city_name, status
)
select
 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 c.id, 'Storage policy draft', 'Test item', 'Storage policy test listing',
 'خوزستان', 'مسجدسلیمان', 'draft'
from public.categories c where c.slug='other'
on conflict (id) do nothing;

-- Seed reservation records through the trusted server role.
set role service_role;
select public.reserve_listing_media_upload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/88888888-8888-4888-8888-888888888888.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/99999999-9999-4999-8999-999999999999.jpg','image/jpeg',1024);
select public.reserve_listing_media_upload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/66666666-6666-4666-8666-666666666666.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/aaaaaaaa-aaaa-4aa1-8aa1-aaaaaaaaaaaa.jpg','image/jpeg',1024);
select public.reserve_listing_media_upload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/44444444-4444-4444-8444-444444444444.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg','image/jpeg',1024);
update kala_private.listing_media_upload_reservations set created_at=pg_catalog.clock_timestamp()-interval '30 minutes', expires_at=pg_catalog.clock_timestamp()-interval '15 minutes' where storage_path='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/44444444-4444-4444-8444-444444444444.jpg';
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);

DO $$
DECLARE
  v_failed boolean := false;
  v_visible integer;
BEGIN
  INSERT INTO storage.objects(bucket_id, name, owner_id)
  VALUES (
    'listing-media',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/88888888-8888-4888-8888-888888888888.jpg',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );
  v_failed := false;
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id) VALUES ('listing-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/99999999-9999-4999-8999-999999999999.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Owner A unexpectedly uploaded directly to the reserved derivative path'; END IF;

  v_failed := false;
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id) VALUES ('listing-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/55555555-5555-4555-8555-555555555555.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Owner A unexpectedly uploaded without a reservation'; END IF;

  v_failed := false;
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id) VALUES ('listing-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/44444444-4444-4444-8444-444444444444.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Owner A unexpectedly used an expired media reservation'; END IF;

  PERFORM set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":true}',false);
  v_failed := false;
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id) VALUES ('listing-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/66666666-6666-4666-8666-666666666666.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'Anonymous Auth unexpectedly uploaded reserved media'; END IF;
  PERFORM set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);

  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id)
    VALUES (
      'listing-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/22222222-2222-4222-8222-222222222222/99999999-9999-4999-8999-999999999999.jpg',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Owner A unexpectedly uploaded into Owner B listing';
  END IF;

  v_failed := false;
  BEGIN
    INSERT INTO storage.objects(bucket_id, name, owner_id)
    VALUES (
      'listing-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/aaaaaaaa-9999-4999-8999-999999999999.jpg',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'Owner A unexpectedly spoofed another Storage object owner';
  END IF;

  SELECT count(*)::integer INTO v_visible
  FROM storage.objects
  WHERE bucket_id='listing-media'
    AND name LIKE 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/%';
  IF v_visible <> 0 THEN
    RAISE EXCEPTION 'Owner A can read Owner B Storage objects';
  END IF;

  DELETE FROM storage.objects
  WHERE bucket_id='listing-media'
    AND name LIKE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/%';

  SELECT count(*)::integer INTO v_visible
  FROM storage.objects
  WHERE bucket_id='listing-media'
    AND name LIKE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/%';
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Client unexpectedly deleted a Storage object directly';
  END IF;
END $$;

reset role;
\echo 'Private listing-media Storage RLS tests passed.'
