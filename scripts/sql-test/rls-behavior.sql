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
  SELECT count(*) INTO n FROM public.ads WHERE status='draft';
  IF n <> 1 THEN
    RAISE EXCEPTION 'A RLS mismatch: count=%, uid=%, role=%, session=%, bypass=%, rls=%, owner=%, owner-membership=%, row-security=%, replication-role=%, policies=%',
      n,
      auth.uid(),
      current_user,
      session_user,
      (SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user),
      (SELECT relrowsecurity FROM pg_class WHERE oid='public.ads'::regclass),
      pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.ads'::regclass)),
      pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid='public.ads'::regclass), 'USAGE'),
      current_setting('row_security'),
      current_setting('session_replication_role'),
      (SELECT string_agg(policyname || ':' || coalesce(qual,'') || ':' || coalesce(roles::text,''), ' | ')
       FROM pg_policies WHERE schemaname='public' AND tablename='ads');
  END IF;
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

-- A may upload only to its own draft ad folder.
INSERT INTO storage.objects (bucket_id,name,owner_id)
VALUES ('ad-media',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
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
RESET SESSION AUTHORIZATION;

SELECT 'Two-user ads and Storage RLS behavior tests passed in isolated PostgreSQL.' AS result;
