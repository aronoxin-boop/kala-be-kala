\set ON_ERROR_STOP on

-- RLS behavior for private UUID listing-media Storage objects.
-- Run after listing-media-schema.sql and 20261223000400_listing_media_storage_policies.sql.

grant select, insert, delete on storage.objects to authenticated;

insert into storage.objects(bucket_id, name, owner_id)
values (
 'listing-media',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/22222222-2222-4222-8222-222222222222/77777777-7777-4777-8777-777777777777.jpg',
 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
);

set role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);

DO $$
DECLARE
  v_failed boolean := false;
  v_visible integer;
BEGIN
  INSERT INTO storage.objects(bucket_id, name, owner_id)
  VALUES (
    'listing-media',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/88888888-8888-4888-8888-888888888888.jpg',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );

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
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/aaaaaaaa-9999-4999-8999-999999999999.jpg',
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
    AND name LIKE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/%';

  SELECT count(*)::integer INTO v_visible
  FROM storage.objects
  WHERE bucket_id='listing-media'
    AND name LIKE 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111/%';
  IF v_visible <> 1 THEN
    RAISE EXCEPTION 'Client unexpectedly deleted a Storage object directly';
  END IF;
END $$;

reset role;
\echo 'Private listing-media Storage RLS tests passed.'
