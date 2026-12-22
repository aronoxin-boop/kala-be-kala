\set ON_ERROR_STOP on
SET ROLE service_role;
INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
VALUES (
  :'ad_id'::bigint,
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || :'ad_id' || '/' || gen_random_uuid()::text || '.jpg',
  'image/jpeg',2048,7
);
