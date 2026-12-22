\set ON_ERROR_STOP on

-- Fixed identities make the fixture deterministic and entirely disposable.
INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.ads (title,status,owner_id) VALUES
  ('A draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('B draft','draft','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('Public active','active','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- Capture the fixture's generated ID; earlier SQL tests may have consumed ID 1.
SELECT id AS a_ad_id FROM public.ads WHERE title='A draft'
  AND owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' ORDER BY id DESC LIMIT 1 \gset

-- Anonymous users see no drafts and cannot read contact data or private objects.
SET SESSION AUTHORIZATION anon;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 0 THEN RAISE EXCEPTION 'anon can see draft ads'; END IF;
  SELECT count(*) INTO n FROM storage.objects;
  IF n <> 0 THEN RAISE EXCEPTION 'anon can read private Storage objects'; END IF;
  IF has_table_privilege('anon','public.ad_contacts','SELECT') THEN
    RAISE EXCEPTION 'anon can read contact table';
  END IF;
END $$;
RESET SESSION AUTHORIZATION;

-- User A sees its own draft, can edit content, but cannot publish or change status.
-- Diagnostic assertions below intentionally fail with role/RLS context when isolation is incorrect.
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
DO $$
DECLARE n integer;
BEGIN
  -- Earlier RPC tests intentionally create additional draft ads. Assert visibility
  -- against the two fixed fixture rows instead of assuming the table has only one draft.
  SELECT count(*) INTO n FROM public.ads WHERE title='A draft';
  IF n <> 1 THEN
    RAISE EXCEPTION 'A cannot see its own fixture draft (count=%)', n;
  END IF;
  SELECT count(*) INTO n FROM public.ads WHERE title='B draft';
  IF n <> 0 THEN
    RAISE EXCEPTION 'A can see B private fixture draft (count=%)', n;
  END IF;
  UPDATE public.ads SET title='A updated title' WHERE title='A draft' AND owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  BEGIN
    UPDATE public.ads SET status='active' WHERE title='A draft' AND owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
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

-- Reserve the upload through the service-only RPC before the authenticated Storage insert.
-- The Storage policy intentionally rejects direct uploads without this reservation.
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION service_role;
SELECT public.reserve_ad_media_upload(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
  :'a_ad_id'::bigint,
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || :'a_ad_id' || '/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
  'image/jpeg', 1024
);
RESET SESSION AUTHORIZATION;
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);

-- A may upload only to its own draft ad folder, and only with a valid reservation.
INSERT INTO storage.objects (bucket_id,name,owner_id)
VALUES ('ad-media',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || :'a_ad_id' || '/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- A cannot directly delete an object after it has been finalized into metadata.
DO $$
DECLARE n integer;
BEGIN
  DELETE FROM storage.objects
  WHERE bucket_id='ad-media'
    AND name='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'A unexpectedly deleted finalized media'; END IF;
END $$;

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
RESET SESSION AUTHORIZATION;

-- User B cannot see or read A's private object and cannot upload into A's folder.
SET SESSION AUTHORIZATION authenticated;
SELECT set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
DO $$
DECLARE
  n integer;
  v_a_ad_id bigint;
BEGIN
  SELECT id INTO v_a_ad_id
  FROM public.ads
  WHERE title='A updated title'
    AND owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ORDER BY id DESC LIMIT 1;

  SELECT count(*) INTO n FROM storage.objects
  WHERE name='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_a_ad_id::text || '/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg';
  IF n <> 0 THEN RAISE EXCEPTION 'B can read A private object'; END IF;
  BEGIN
    INSERT INTO storage.objects (bucket_id,name,owner_id)
    VALUES ('ad-media',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/' || v_a_ad_id::text || '/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    RAISE EXCEPTION 'B unexpectedly uploaded into A folder';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET SESSION AUTHORIZATION;

-- Verify legacy column-level ACLs were removed, not just table-level grants.
RESET SESSION AUTHORIZATION;
DO $$
BEGIN
  IF has_column_privilege('anon','public.ads','status','UPDATE') THEN
    RAISE EXCEPTION 'anon retains UPDATE on ads.status';
  END IF;
  IF has_column_privilege('authenticated','public.ads','status','UPDATE') THEN
    RAISE EXCEPTION 'authenticated retains UPDATE on ads.status';
  END IF;
  IF has_column_privilege('authenticated','public.ads','owner_id','UPDATE') THEN
    RAISE EXCEPTION 'authenticated retains UPDATE on ads.owner_id';
  END IF;
  IF has_column_privilege('anon','public.ads','owner_id','SELECT') THEN
    RAISE EXCEPTION 'anon can read ads.owner_id';
  END IF;
  IF has_column_privilege('anon','public.ads','title','INSERT') THEN
    RAISE EXCEPTION 'anon retains INSERT on ads.title';
  END IF;
  IF NOT has_column_privilege('authenticated','public.ads','title','UPDATE') THEN
    RAISE EXCEPTION 'authenticated lost permitted title UPDATE';
  END IF;
  IF has_table_privilege('anon','public.ad_contacts','SELECT') THEN
    RAISE EXCEPTION 'anon can read ad_contacts';
  END IF;
  -- RLS does not protect TRUNCATE; table ACLs must deny it explicitly.
  IF has_table_privilege('anon','public.ads','TRUNCATE') THEN
    RAISE EXCEPTION 'anon retains TRUNCATE on ads';
  END IF;
  IF has_table_privilege('authenticated','public.ads','TRUNCATE') THEN
    RAISE EXCEPTION 'authenticated retains TRUNCATE on ads';
  END IF;
  IF has_table_privilege('anon','public.ads','INSERT')
     OR has_table_privilege('anon','public.ads','UPDATE')
     OR has_table_privilege('anon','public.ads','DELETE') THEN
    RAISE EXCEPTION 'anon retains table-level mutation privileges on ads';
  END IF;
  IF has_table_privilege('authenticated','public.ads','TRUNCATE') THEN
    RAISE EXCEPTION 'authenticated retains table-level TRUNCATE on ads';
  END IF;
END $$;

SELECT 'Two-user ads and Storage RLS behavior tests passed in isolated PostgreSQL.' AS result;
