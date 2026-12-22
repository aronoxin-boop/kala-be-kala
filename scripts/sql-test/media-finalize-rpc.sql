\set ON_ERROR_STOP on

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict do nothing;

insert into public.ads(id,title,status,owner_id)
values (7001,'Finalize RPC draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

insert into storage.objects(bucket_id,name,owner_id)
values (
  'ad-media',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

insert into storage.objects(bucket_id,name,owner_id)
values (
  'ad-media',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);

set role service_role;
create temporary table expected_finalize_id (id uuid not null);
select set_config('request.jwt.claim.role','service_role',false);

insert into expected_finalize_id
select public.finalize_ad_media(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
 7001::bigint,
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
 'image/jpeg', 1024::bigint, 0::smallint
);

do $$
declare
  v_retry_id uuid;
  v_expected_id uuid;
  v_count integer;
begin
  select id into v_expected_id from expected_finalize_id;

  v_retry_id := public.finalize_ad_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    7001::bigint,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
    'image/jpeg', 1024::bigint, 0::smallint
  );

  if v_retry_id is distinct from v_expected_id then
    raise exception 'Idempotent retry returned a different media UUID';
  end if;

  select count(*)::integer into v_count
  from public.ad_media where ad_id=7001;

  if v_count <> 1 then
    raise exception 'Idempotent retry created % rows; expected 1', v_count;
  end if;

  begin
    perform public.finalize_ad_media(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid,
      7001::bigint,
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc/7001/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
      'image/jpeg', 1024::bigint, 0::smallint
    );
    raise exception 'Wrong owner was unexpectedly accepted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      999999::bigint,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/999999/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
      'image/jpeg', 1024::bigint, 0::smallint
    );
    raise exception 'Missing ad was unexpectedly accepted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      7001::bigint,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
      'image/jpeg', 1024::bigint, 0::smallint
    );
    raise exception 'Missing Storage object was unexpectedly accepted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      7001::bigint,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
      'image/jpeg', 52428801::bigint, 0::smallint
    );
    raise exception 'Oversized metadata was unexpectedly accepted';
  exception when check_violation then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      7001::bigint,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
      'image/jpeg', 2048::bigint, 0::smallint
    );
    raise exception 'Changed metadata for an existing path was unexpectedly accepted';
  exception when unique_violation then
    null;
  end;

  for i in 1..20 loop
    if not public.consume_ad_media_finalize_quota(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
    ) then
      raise exception 'Quota rejected request % before reaching the limit', i;
    end if;
  end loop;

  if public.consume_ad_media_finalize_quota(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
  ) then
    raise exception 'Quota accepted a 21st request in the same minute';
  end if;
end
$$;

reset role;

select 'Atomic finalize RPC tests passed.' as result;
