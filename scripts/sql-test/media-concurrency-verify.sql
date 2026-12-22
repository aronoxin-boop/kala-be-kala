\set ON_ERROR_STOP on
SELECT count(*) AS media_count FROM public.ad_media WHERE ad_id=:'ad_id'::bigint;
DROP TRIGGER aaa_test_pause_ad_media_lock ON public.ad_media;
DROP FUNCTION public.test_pause_ad_media_lock();
