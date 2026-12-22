\set ON_ERROR_STOP on

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict do nothing;

insert into public.ads(id,title,status,owner_id)
values (7001,'Finalize RPC draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

set role service_role;

select set_config('request.jwt.claim.role','service_role',false);

select public.finalize_ad_media(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 7001,
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
 'image/jpeg', 1024, 0
) as first_media_id
\gset

select public.finalize_ad_media(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 7001,
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg',
 'image/jpeg', 1024, 0
) as retry_media_id
\gset

reset role;

do $$
declare
  v_count integer;
  v_id uuid;
begin
  select count(*)::integer, min(id::text)::uuid
    into v_count, v_id
  from public.ad_media where ad_id=7001;

  if v_count <> 1 then
    raise exception 'Idempotent retry created % rows; expected 1', v_count;
  end if;

  if v_id is distinct from :'first_media_id'::uuid then
    raise exception 'Retry did not preserve the first media UUID';
  end if;
end
$$;

set role service_role;

do $$
begin
  begin
    perform public.finalize_ad_media(
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      7001,
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc/7001/dddddddd-dddd-4ddd-8ddd-dddddddddddd.jpg',
      'image/jpeg', 1024, 0
    );
    raise exception 'Wrong owner was unexpectedly accepted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      999999,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/999999/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.jpg',
      'image/jpeg', 1024, 0
    );
    raise exception 'Missing ad was unexpectedly accepted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      7001,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
      'image/jpeg', 52428801, 0
    );
    raise exception 'Oversized metadata was unexpectedly accepted';
  exception when check_violation then
    null;
  end;
end
$$;

reset role;

select 'Atomic finalize RPC tests passed.' as result;
