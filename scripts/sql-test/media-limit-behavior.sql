\set ON_ERROR_STOP on

INSERT INTO auth.users (id) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
ON CONFLICT DO NOTHING;

INSERT INTO public.ads (title,status,owner_id)
VALUES ('Media limit test','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
RETURNING id \gset
SELECT set_config('test.ad_id', :'id', false);

SET ROLE service_role;
DO $$
DECLARE
  i integer;
  v_ad_id bigint;
  v_path text;
  v_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$';
BEGIN
  v_ad_id := current_setting('test.ad_id')::bigint;

  FOR i IN 1..8 LOOP
    v_path := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.jpg';
    IF NOT (v_path ~* v_pattern) THEN
      RAISE EXCEPTION 'Generated path does not match expected format: %', v_path;
    END IF;
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (v_ad_id, v_path, 'image/jpeg', 2048, i-1);
  END LOOP;

  BEGIN
    v_path := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.jpg';
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (v_ad_id, v_path, 'image/jpeg', 2048, 0);
    RAISE EXCEPTION 'The ninth media row was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF (SELECT count(*) FROM public.ad_media WHERE ad_id=v_ad_id) <> 8 THEN
    RAISE EXCEPTION 'Expected exactly eight media rows after rejecting the ninth';
  END IF;

  BEGIN
    v_path := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_ad_id::text || '/' || gen_random_uuid()::text || '.exe';
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (v_ad_id, v_path, 'application/x-msdownload', 2048, 0);
    RAISE EXCEPTION 'Invalid MIME/path was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;
RESET ROLE;

SELECT 'Eight-file cap and metadata constraints passed.' AS result;
