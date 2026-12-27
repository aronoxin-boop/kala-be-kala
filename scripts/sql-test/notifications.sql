\set ON_ERROR_STOP on
-- Run after swap offers, conversations, and user-blocking drafts plus their test fixtures.
insert into public.listings(
 id,owner_id,category_id,title,offered_item,description,
 province_name,city_name,status,published_at,expires_at
) values
 ('99999999-9999-4999-8999-999999999991','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  (select id from public.categories where slug='digital'),
  'آگهی مستقل اعلان الف','موبایل','آگهی اختصاصی آزمون اعلان',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('99999999-9999-4999-8999-999999999992','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی مستقل اعلان ب','خودرو','آگهی اختصاصی آزمون اعلان',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('99999999-9999-4999-8999-999999999993','cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  (select id from public.categories where slug='agriculture-industry'),
  'آگهی مستقل اعلان ج','تجهیزات','آگهی اختصاصی آزمون اعلان',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days')
on conflict(id) do nothing;
do $$
begin
  if has_function_privilege('anon','public.list_my_notifications(integer)','EXECUTE')
     or has_function_privilege('anon','public.count_my_unread_notifications()','EXECUTE')
     or has_function_privilege('anon','public.mark_my_notification_read(uuid)','EXECUTE')
     or has_function_privilege('anon','public.mark_all_my_notifications_read()','EXECUTE') then
    raise exception 'anon can execute a notification RPC';
  end if;
  if has_table_privilege('authenticated','kala_private.user_notifications','SELECT')
     or has_table_privilege('authenticated','kala_private.user_notifications','INSERT')
     or has_table_privilege('authenticated','kala_private.user_notifications','UPDATE') then
    raise exception 'authenticated has direct notification table access';
  end if;
end $$;

set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '99999999-9999-4999-8999-999999999992',null,
 '[{"listing_id":"99999999-9999-4999-8999-999999999991","giver":"proposer"},
   {"listing_id":"99999999-9999-4999-8999-999999999992","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as notification_offer_id \gset
select set_config('test.notification_offer_id', :'notification_offer_id', false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.notification_offer_id')::uuid and kind='new_offer';
 if n<>0 then raise exception 'Offer creator received their own offer notification'; end if;
end $$;

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.notification_offer_id')::uuid and kind='new_offer';
 if n<>1 then raise exception 'Offer recipient must receive exactly one notification, got %',n; end if;
 if public.count_my_unread_notifications()<>1 then raise exception 'Unread count is incorrect'; end if;
end $$;

select public.submit_swap_offer(
 null,current_setting('test.notification_offer_id')::uuid,
 '[{"listing_id":"99999999-9999-4999-8999-999999999991","giver":"proposer"},
   {"listing_id":"99999999-9999-4999-8999-999999999992","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '1 day'
);
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.notification_offer_id')::uuid and kind='counteroffer';
 if n<>1 then raise exception 'Counteroffer recipient did not receive exactly one notification'; end if;
end $$;
select public.mark_all_my_notifications_read();
do $$
begin
 if public.count_my_unread_notifications()<>0 then raise exception 'Mark-all-read did not clear unread count'; end if;
end $$;

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.notification_offer_id')::uuid;
 if n<>1 then raise exception 'B should only see B-owned notifications'; end if;
end $$;
select public.mark_all_my_notifications_read();

-- Use moderator C for the message test: A has already exercised the chat rate
-- limit in the preceding suite, and B has an active moderation restriction.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '99999999-9999-4999-8999-999999999991',null,
 '[{"listing_id":"99999999-9999-4999-8999-999999999993","giver":"proposer"},
   {"listing_id":"99999999-9999-4999-8999-999999999991","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as message_offer_id \gset
select set_config('test.message_offer_id', :'message_offer_id', false);

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.message_offer_id')::uuid and kind='new_offer';
 if n<>1 then raise exception 'New message test offer did not notify its recipient'; end if;
end $$;
select public.mark_all_my_notifications_read();

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
select public.open_offer_conversation(current_setting('test.message_offer_id')::uuid) as notification_conversation_id \gset
select public.send_conversation_message(:'notification_conversation_id'::uuid,'متن خصوصی نباید در اعلان کپی شود.');

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.list_my_notifications(50)
 where offer_id=current_setting('test.message_offer_id')::uuid and kind='new_message';
 if n<>1 then raise exception 'Message recipient did not receive exactly one notification'; end if;
end $$;
select public.mark_my_notification_read((select notification_id from public.list_my_notifications(50) where offer_id=current_setting('test.message_offer_id')::uuid and kind='new_message' limit 1));
do $$
begin
 if public.count_my_unread_notifications()<>0 then raise exception 'Mark-one-read did not clear unread count'; end if;
end $$;

select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":true}',false);
do $$
begin
 begin
  perform public.list_my_notifications(30);
  raise exception 'Anonymous Auth unexpectedly listed notifications';
 exception when sqlstate '28000' then null;
 end;
end $$;
reset session authorization;
select 'notification privacy and lifecycle tests passed' as result;
