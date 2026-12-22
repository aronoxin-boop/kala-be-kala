\set ON_ERROR_STOP on
SET ROLE service_role;
INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
SELECT :'ad_id'::bigint,
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || :'ad_id' || '/' || gen_random_uuid()::text || '.jpg',
       'image/jpeg',2048,g
FROM generate_series(0,6) AS g;
RESET ROLE;

-- Test-only trigger: hold the same per-ad advisory lock briefly so two
-- concurrent inserts contend deterministically before the real cap trigger.
CREATE OR REPLACE FUNCTION public.test_pause_ad_media_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.ad_id::text, 0)
  );
  PERFORM pg_catalog.pg_sleep(1);
  RETURN NEW;
END
$$;

CREATE TRIGGER aaa_test_pause_ad_media_lock
BEFORE INSERT ON public.ad_media
FOR EACH ROW EXECUTE FUNCTION public.test_pause_ad_media_lock();
