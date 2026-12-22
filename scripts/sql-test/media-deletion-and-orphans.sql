\set ON_ERROR_STOP on
set role service_role;
do $$
declare v_media_id uuid; v_path text; v_state text; v_paths text[]; v_expected text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/11111111-1111-4111-8111-111111111111.jpg';
begin
  select id into v_media_id from public.ad_media where ad_id=7001 limit 1;
  if v_media_id is null then raise exception 'Expected finalized media for deletion test'; end if;
  v_path := public.claim_ad_media_delete('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, v_media_id);
  if v_path is null then raise exception 'Deletion claim did not return the storage path'; end if;
  select deletion_state into v_state from public.ad_media where id=v_media_id;
  if v_state <> 'deleting' then raise exception 'Media was not marked deleting'; end if;
  if not public.release_ad_media_delete('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, v_media_id) then raise exception 'Failed Storage removal could not release deletion claim'; end if;
  select deletion_state into v_state from public.ad_media where id=v_media_id;
  if v_state <> 'ready' then raise exception 'Released media did not return to ready state'; end if;
  v_path := public.claim_ad_media_delete('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, v_media_id);
  -- Simulate Storage API remove in this disposable PostgreSQL fixture only.
  delete from storage.objects where name = v_path;
  if not public.finish_ad_media_delete('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, v_media_id, v_path) then raise exception 'Could not finalize metadata deletion'; end if;
  if exists (select 1 from public.ad_media where id=v_media_id) then raise exception 'Media metadata remained after successful deletion'; end if;

  -- Keep a separate finalized file for the subsequent two-user RLS test.
  perform public.finalize_ad_media(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid,
    7001::bigint,
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
    'image/jpeg', 1024::bigint, 1::smallint
  );
end
$$;
reset role;
insert into public.ads(id,title,status,owner_id) values
 (7003,'Active media must be preserved','active','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into storage.objects(bucket_id,name,owner_id,created_at) values
 ('ad-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/11111111-1111-4111-8111-111111111111.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()-interval '25 hours'),
 ('ad-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/22222222-2222-4222-8222-222222222222.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()),
 ('ad-media','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7003/33333333-3333-4333-8333-333333333333.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()-interval '25 hours'),
 ('ad-media','malformed/path/not-a-uuid.jpg','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()-interval '25 hours');
set role service_role;
do $$
declare v_paths text[]; v_expected text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7001/11111111-1111-4111-8111-111111111111.jpg';
begin
  select array_agg(storage_path) into v_paths from public.claim_ad_media_orphans(50);
  if coalesce(array_length(v_paths,1),0) <> 1 or v_paths[1] <> v_expected then
    raise exception 'Orphan sweep selected unexpected candidates: %', v_paths;
  end if;
  -- Simulates Storage API removal in this disposable SQL test fixture only.
  delete from storage.objects where name = v_expected;
  if not public.complete_ad_media_orphan(v_expected) then raise exception 'Orphan queue completion failed'; end if;
  if exists (select 1 from public.claim_ad_media_orphans(50)) then raise exception 'Unexpected orphan candidate after cleanup'; end if;
end
$$;
reset role;
select 'Safe media deletion and orphan cleanup SQL tests passed.' as result;
