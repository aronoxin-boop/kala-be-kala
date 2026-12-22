\set ON_ERROR_STOP on

-- Diagnostic guard: ensure the generated object path matches the database constraint.
DO $
DECLARE
  v_path text := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/3/' || gen_random_uuid()::text || '.jpg';
  v_constraint text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO v_constraint
  FROM pg_constraint
  WHERE conrelid='public.ad_media'::regclass AND conname='ad_media_path_shape';
  RAISE NOTICE 'test path: %', v_path;
  RAISE NOTICE 'constraint: %', v_constraint;
  IF NOT (v_path ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.ads (title,status,owner_id) VALUES
  ('A draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('B draft','draft','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('Public active','active','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.ad_media (ad_id,storage_path,mime_type,byte_size,sort_order)
SELECT 3,
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/3/' || gen_random_uuid()::text || '.jpg',
  'image/jpeg',1024,0;

-- Anonymous users see active ads and their display metadata, never private objects.
SET ROLE anon;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 0 THEN RAISE EXCEPTION 'anon can see draft ads'; END IF;
  SELECT count(*) INTO n FROM public.ad_media WHERE ad_id=3;
  IF n <> 1 THEN RAISE EXCEPTION 'anon cannot see active-ad display metadata'; END IF;
  SELECT count(*) INTO n FROM storage.objects;
  IF n <> 0 THEN RAISE EXCEPTION 'anon can read private Storage objects'; END IF;
  IF has_table_privilege('anon','public.ad_contacts','SELECT') THEN
    RAISE EXCEPTION 'anon can read contact table';
  END IF;
END $$;
RESET ROLE;

-- User A sees own draft + active public ads, can edit content, but cannot publish.
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
SET ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 1 THEN RAISE EXCEPTION 'A should see exactly its own draft'; END IF;
  UPDATE public.ads SET title='A updated title' WHERE id=1;
  BEGIN
    UPDATE public.ads SET status='active' WHERE id=1;
    RAISE EXCEPTION 'A unexpectedly updated status';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.ads(title,status,owner_id)
    VALUES ('A attempted publication','active','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    RAISE EXCEPTION 'A unexpectedly inserted an active ad';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

INSERT INTO storage.objects (bucket_id,name,owner_id)
VALUES ('ad-media',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

DO $$
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id,name,owner_id)
    VALUES ('ad-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/3/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    RAISE EXCEPTION 'A unexpectedly uploaded into a non-owned/non-draft ad';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- User B cannot see or read A's draft object and cannot upload into A's folder.
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
SET ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM storage.objects
  WHERE name='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg';
  IF n <> 0 THEN RAISE EXCEPTION 'B can read A private object'; END IF;
  BEGIN
    INSERT INTO storage.objects (bucket_id,name,owner_id)
    VALUES ('ad-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    RAISE EXCEPTION 'B unexpectedly uploaded into A folder';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- The trusted server role alone can create metadata; trigger enforces the 8-file cap.
SET ROLE service_role;
DO $$
DECLARE i integer;
BEGIN
  FOR i IN 1..8 LOOP
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (1,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg',2048,i-1);
  END LOOP;
  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (1,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg',2048,0);
    RAISE EXCEPTION 'Ninth media record unexpectedly inserted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT 'RLS behavior and media-limit tests passed in the isolated PostgreSQL fixture.' AS result;
) THEN
    RAISE EXCEPTION 'Generated test path does not match regex';
  END IF;
END $;

-- Fixed identities make the fixture deterministic and entirely disposable.
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.ads (title,status,owner_id) VALUES
  ('A draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('B draft','draft','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('Public active','active','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.ad_media (ad_id,storage_path,mime_type,byte_size,sort_order)
SELECT 3,
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/3/' || gen_random_uuid()::text || '.jpg',
  'image/jpeg',1024,0;

-- Anonymous users see active ads and their display metadata, never private objects.
SET ROLE anon;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 0 THEN RAISE EXCEPTION 'anon can see draft ads'; END IF;
  SELECT count(*) INTO n FROM public.ad_media WHERE ad_id=3;
  IF n <> 1 THEN RAISE EXCEPTION 'anon cannot see active-ad display metadata'; END IF;
  SELECT count(*) INTO n FROM storage.objects;
  IF n <> 0 THEN RAISE EXCEPTION 'anon can read private Storage objects'; END IF;
  IF has_table_privilege('anon','public.ad_contacts','SELECT') THEN
    RAISE EXCEPTION 'anon can read contact table';
  END IF;
END $$;
RESET ROLE;

-- User A sees own draft + active public ads, can edit content, but cannot publish.
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
SET ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 1 THEN RAISE EXCEPTION 'A should see exactly its own draft'; END IF;
  UPDATE public.ads SET title='A updated title' WHERE id=1;
  BEGIN
    UPDATE public.ads SET status='active' WHERE id=1;
    RAISE EXCEPTION 'A unexpectedly updated status';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.ads(title,status,owner_id)
    VALUES ('A attempted publication','active','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    RAISE EXCEPTION 'A unexpectedly inserted an active ad';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

INSERT INTO storage.objects (bucket_id,name,owner_id)
VALUES ('ad-media',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

DO $$
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id,name,owner_id)
    VALUES ('ad-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/3/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    RAISE EXCEPTION 'A unexpectedly uploaded into a non-owned/non-draft ad';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- User B cannot see or read A's draft object and cannot upload into A's folder.
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
SET ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM storage.objects
  WHERE name='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg';
  IF n <> 0 THEN RAISE EXCEPTION 'B can read A private object'; END IF;
  BEGIN
    INSERT INTO storage.objects (bucket_id,name,owner_id)
    VALUES ('ad-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    RAISE EXCEPTION 'B unexpectedly uploaded into A folder';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- The trusted server role alone can create metadata; trigger enforces the 8-file cap.
SET ROLE service_role;
DO $$
DECLARE i integer;
BEGIN
  FOR i IN 1..8 LOOP
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (1,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg',2048,i-1);
  END LOOP;
  BEGIN
    INSERT INTO public.ad_media(ad_id,storage_path,mime_type,byte_size,sort_order)
    VALUES (1,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/' || gen_random_uuid()::text || '.jpg',
      'image/jpeg',2048,0);
    RAISE EXCEPTION 'Ninth media record unexpectedly inserted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
RESET ROLE;

SELECT 'RLS behavior and media-limit tests passed in the isolated PostgreSQL fixture.' AS result;
