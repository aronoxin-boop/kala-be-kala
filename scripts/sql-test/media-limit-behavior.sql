\set ON_ERROR_STOP on

-- Test only the trusted server path. All rows live in the disposable CI database.
INSERT INTO auth.users (id) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
ON CONFLICT DO NOTHING;

INSERT INTO public.ads (title,status,owner_id)
VALUES ('Media limit test','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
RETURNING id \gset
SELECT set_config('test.ad_id', :'id', false);

WITH sample AS (
  SELECT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || :'id' || '/' ||
         gen_random_uuid()::text || '.jpg' AS path
)
SELECT path, path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$' AS regex_matches
FROM sample;

SET ROLE service_role;
DO $$
DECLARE
  i integer;
  v_ad_id bigint;
  v_path text;
BEGIN
  v_ad_id := current_setting('test.ad_id')::bigint;

  FOR i IN 1..8 LOOP
    v_path := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.jpg';
    RAISE NOTICE 'media path %, regex match %', v_path, v_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)

  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (
      v_ad_id,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg', 2048, 0
    );
    RAISE EXCEPTION 'The ninth media row was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF (SELECT count(*) FROM public.ad_media WHERE ad_id=v_ad_id) <> 8 THEN
    RAISE EXCEPTION 'Expected exactly eight media rows after rejecting the ninth';
  END IF;

  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (
      v_ad_id,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.exe',
      'application/x-msdownload', 2048, 0
    );
    RAISE EXCEPTION 'Invalid MIME/path was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;
RESET ROLE;

SELECT 'Eight-file limit and media metadata constraints passed.' AS result;
;
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (v_ad_id, v_path, 'image/jpeg', 2048, i-1);
  END LOOP;

  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (
      v_ad_id,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg', 2048, 0
    );
    RAISE EXCEPTION 'The ninth media row was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF (SELECT count(*) FROM public.ad_media WHERE ad_id=v_ad_id) <> 8 THEN
    RAISE EXCEPTION 'Expected exactly eight media rows after rejecting the ninth';
  END IF;

  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (
      v_ad_id,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.exe',
      'application/x-msdownload', 2048, 0
    );
    RAISE EXCEPTION 'Invalid MIME/path was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;
RESET ROLE;

SELECT 'Eight-file limit and media metadata constraints passed.' AS result;
