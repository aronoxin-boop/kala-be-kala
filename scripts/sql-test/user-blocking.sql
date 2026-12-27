\set ON_ERROR_STOP on
-- Disposable PostgreSQL integration test after canonical listing, offer,
-- conversation and content-reporting drafts.
insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
on conflict(id) do nothing;
insert into public.profiles(id,display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','کاربر الف'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','کاربر ب')
on conflict(id) do nothing;
insert into public.listings(id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at)
values (gen_random_uuid(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select id from public.categories where slug='vehicles'),'خودرو الف','خودرو','شرح تستی','خوزستان','اهواز','active',pg_catalog.now())
returning id as listing_a \gset
insert into public.listings(id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at)
values (gen_random_uuid(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',(select id from public.categories where slug='real-estate'),'زمین ب','زمین','شرح تستی','خوزستان','اهواز','active',pg_catalog.now())
returning id as listing_b \gset
insert into public.listings(id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at)
values (gen_random_uuid(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',(select id from public.categories where slug='digital'),'موبایل الف','موبایل','شرح تستی','خوزستان','اهواز','active',pg_catalog.now())
returning id as listing_c \gset
insert into public.listings(id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at)
values (gen_random_uuid(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',(select id from public.categories where slug='home-appliances'),'یخچال ب','یخچال','شرح تستی','خوزستان','اهواز','active',pg_catalog.now())
returning id as listing_d \gset

set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 current_setting('test.listing_b')::uuid,null,
 jsonb_build_array(jsonb_build_object('listing_id',current_setting('test.listing_a')::uuid,'giver','proposer'),jsonb_build_object('listing_id',current_setting('test.listing_b')::uuid,'giver','recipient')),
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select public.open_offer_conversation(:'offer_id') as conversation_id \gset
select set_config('test.conversation_id', :'conversation_id', false);
select set_config('test.offer_id', :'offer_id', false);
select set_config('test.listing_a', :'listing_a', false);
select set_config('test.listing_b', :'listing_b', false);
select set_config('test.listing_c', :'listing_c', false);
select set_config('test.listing_d', :'listing_d', false);
select public.block_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select public.block_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$
begin
 if (select count(*) from public.list_my_blocked_users())<>1 then
   raise exception 'Block operation was not idempotent or owner list is wrong';
 end if;
 begin
   perform public.block_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
   raise exception 'Self-block was unexpectedly accepted';
 exception when sqlstate '22023' then null;
 end;
end $$;
reset session authorization;

set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
begin
 if (select count(*) from public.list_my_blocked_users())<>0 then
   raise exception 'A user can see another account block list';
 end if;
 begin
   perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,'پیام پس از مسدودسازی');
   raise exception 'Message after block was unexpectedly accepted';
 exception when sqlstate '42501' then null;
 end;
 begin
   perform public.submit_swap_offer(
    null,current_setting('test.offer_id')::uuid,
    jsonb_build_array(jsonb_build_object('listing_id',current_setting('test.listing_a')::uuid,'giver','proposer'),jsonb_build_object('listing_id',current_setting('test.listing_b')::uuid,'giver','recipient')),
    null,pg_catalog.now()+interval '2 days'
   );
   raise exception 'Counteroffer after block was unexpectedly accepted';
 exception when sqlstate '42501' then null;
 end;
 begin
   perform public.submit_swap_offer(
    current_setting('test.listing_c')::uuid,null,
    jsonb_build_array(jsonb_build_object('listing_id',current_setting('test.listing_d')::uuid,'giver','proposer'),jsonb_build_object('listing_id',current_setting('test.listing_c')::uuid,'giver','recipient')),
    null,pg_catalog.now()+interval '2 days'
   );
   raise exception 'New offer after block was unexpectedly accepted';
 exception when sqlstate '42501' then null;
 end;
end $$;
reset session authorization;

set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.unblock_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $$
begin
 if exists(select 1 from public.list_my_blocked_users()) then
   raise exception 'Unblock did not remove the owner block';
 end if;
 if not exists(select 1 from public.conversations where id=current_setting('test.conversation_id')::uuid) then
   raise exception 'Blocking unexpectedly deleted historical conversation';
 end if;
end $$;
reset session authorization;
