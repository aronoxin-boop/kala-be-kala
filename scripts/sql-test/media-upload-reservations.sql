\set ON_ERROR_STOP on

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict do nothing;

insert into public.ads(id,title,status,owner_id)
values (7901,'Upload reservation draft','draft','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict (id) do nothing;

set role service_role;
select set_config('request.jwt.claim.role','service_role',false);

create temporary table reservation_ids(id uuid not null);
insert into reservation_ids
select public.reserve_ad_media_upload(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
 7901,
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/11111111-1111-4111-8111-111111111111.jpg',
 'image/jpeg', 1024
);

do $$
declare
  v_id uuid;
  v_retry uuid;
  v_count integer;
begin
  select id into v_id from reservation_ids;
  v_retry := public.reserve_ad_media_upload(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    7901::bigint,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/11111111-1111-4111-8111-111111111111.jpg',
    'image/jpeg', 1024
  );
  if v_retry is distinct from v_id then
    raise exception 'Identical reservation retry returned a different ID';
  end if;

  begin
    perform public.reserve_ad_media_upload(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      7901,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/11111111-1111-4111-8111-111111111111.jpg',
      'image/jpeg', 2048
    );
    raise exception 'Reservation accepted changed size for an existing path';
  exception when unique_violation then
    null;
  end;

  insert into storage.objects(bucket_id,name,owner_id)
  values (
    'ad-media',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/11111111-1111-4111-8111-111111111111.jpg',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );

  perform public.finalize_ad_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    7901::bigint,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/11111111-1111-4111-8111-111111111111.jpg',
    'image/jpeg', 1024::bigint, 0::smallint
  );

  if not exists (
    select 1 from kala_private.ad_media_upload_reservations
    where id = v_id and state = 'consumed' and consumed_at is not null
  ) then
    raise exception 'Finalization did not atomically consume its reservation';
  end if;

  select count(*)::integer into v_count from public.ad_media where ad_id = 7901;
  if v_count <> 1 then
    raise exception 'Expected one finalized media row, got %', v_count;
  end if;

  -- A path without a reservation must not be finalized.
  insert into storage.objects(bucket_id,name,owner_id)
  values (
    'ad-media',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/22222222-2222-4222-8222-222222222222.jpg',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  );
  begin
    perform public.finalize_ad_media(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
      7901::bigint,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/22222222-2222-4222-8222-222222222222.jpg',
      'image/jpeg', 1024::bigint, 1::smallint
    );
    raise exception 'Finalization without reservation was accepted';
  exception when insufficient_privilege then
    null;
  end;
end
$$;

reset role;

-- Storage INSERT must require a valid reservation tied to auth.uid().
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
set role service_role;
select public.reserve_ad_media_upload(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
 7901,
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/33333333-3333-4333-8333-333333333333.jpg',
 'image/jpeg', 2048
);
reset role;
set role authenticated;
insert into storage.objects(bucket_id,name,owner_id)
values (
 'ad-media',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7901/33333333-3333-4333-8333-333333333333.jpg',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
);
reset role;

select 'Atomic upload reservation tests passed.' as result;
