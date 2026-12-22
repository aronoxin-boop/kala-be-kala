\set ON_ERROR_STOP on

insert into auth.users(id) values
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
on conflict do nothing;

set role service_role;
do $$
declare
  v_i integer;
  v_allowed boolean;
begin
  for v_i in 1..10 loop
    v_allowed := public.consume_ad_media_delete_quota('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid);
    if v_allowed is distinct from true then
      raise exception 'Deletion quota rejected request % before the limit of 10', v_i;
    end if;
  end loop;

  v_allowed := public.consume_ad_media_delete_quota('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid);
  if v_allowed is distinct from false then
    raise exception 'Deletion quota accepted an 11th request';
  end if;

  v_allowed := public.consume_ad_media_delete_quota('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid);
  if v_allowed is distinct from true then
    raise exception 'Deletion quota was incorrectly shared across users';
  end if;
end
$$;
reset role;

select 'Per-user media deletion quota SQL tests passed.' as result;
