\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/3/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg'
    ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$') THEN
    RAISE EXCEPTION 'Expected canonical UUID storage path to match the ad_media constraint';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT has_column_privilege('anon','public.ad_media','storage_path','SELECT') = false THEN
    RAISE EXCEPTION 'anon unexpectedly has SELECT on ad_media.storage_path';
  END IF;
  IF NOT has_column_privilege('authenticated','public.ad_media','storage_path','SELECT') = false THEN
    RAISE EXCEPTION 'authenticated unexpectedly has SELECT on ad_media.storage_path';
  END IF;
  IF NOT has_column_privilege('service_role','public.ad_media','storage_path','SELECT') THEN
    RAISE EXCEPTION 'service_role must be able to read storage_path';
  END IF;
  IF NOT has_table_privilege('service_role','public.ad_media','INSERT') THEN
    RAISE EXCEPTION 'service_role must be able to insert validated media metadata';
  END IF;
  IF has_function_privilege('anon','public.finalize_ad_media(uuid,bigint,text,text,bigint,smallint)','EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute the media finalization RPC';
  END IF;
  IF has_function_privilege('authenticated','public.finalize_ad_media(uuid,bigint,text,text,bigint,smallint)','EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute the media finalization RPC';
  END IF;
  IF NOT has_function_privilege('service_role','public.finalize_ad_media(uuid,bigint,text,text,bigint,smallint)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the media finalization RPC';
  END IF;
  IF has_function_privilege('anon','public.consume_ad_media_finalize_quota(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.consume_ad_media_finalize_quota(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Client roles must not execute the media finalization quota RPC';
  END IF;
  IF NOT has_function_privilege('service_role','public.consume_ad_media_finalize_quota(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the media finalization quota RPC';
  END IF;
  IF has_column_privilege('authenticated','public.ads','status','UPDATE') THEN
    RAISE EXCEPTION 'authenticated must not update ads.status';
  END IF;
  IF has_column_privilege('authenticated','public.ads','owner_id','UPDATE') THEN
    RAISE EXCEPTION 'authenticated must not update ads.owner_id';
  END IF;
  IF NOT has_column_privilege('authenticated','public.ads','title','UPDATE') THEN
    RAISE EXCEPTION 'authenticated should be able to update ad content';
  END IF;
  IF has_table_privilege('authenticated','public.ad_media','DELETE') THEN
    RAISE EXCEPTION 'authenticated must not directly delete media metadata';
  END IF;
  IF NOT has_table_privilege('service_role','public.ad_media','DELETE') THEN
    RAISE EXCEPTION 'service_role must be able to finalize trusted media deletion';
  END IF;
  IF has_function_privilege('authenticated','public.claim_ad_media_delete(uuid,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.claim_ad_media_delete(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Client roles must not execute trusted media deletion RPCs';
  END IF;
  IF NOT has_function_privilege('service_role','public.claim_ad_media_delete(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute trusted media deletion RPCs';
  END IF;
  IF has_function_privilege('authenticated','public.claim_ad_media_orphans(integer)','EXECUTE')
     OR has_function_privilege('anon','public.claim_ad_media_orphans(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Client roles must not execute orphan cleanup RPCs';
  END IF;
  IF NOT has_function_privilege('service_role','public.claim_ad_media_orphans(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute orphan cleanup RPCs';
  END IF;
  IF has_table_privilege('anon','public.ad_contacts','SELECT') THEN
    RAISE EXCEPTION 'anon must not read ad_contacts';
  END IF;
  IF (SELECT count(*) FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname LIKE 'ad_media_storage_%') <> 3 THEN
    RAISE EXCEPTION 'Expected exactly three private Storage policies';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.ad_media'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on ad_media';
  END IF;
END $$;
SELECT 'PostgreSQL draft compilation and privilege assertions passed.' AS result;
