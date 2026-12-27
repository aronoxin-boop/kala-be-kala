\set ON_ERROR_STOP on

-- Disposable PostgreSQL fixture only. Run after offer_conversations.sql and
-- 20261225000400_content-reporting-and-safety.sql.

insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd')
on conflict(id) do nothing;

insert into public.profiles(id,display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','گزارش‌دهنده آزمایشی'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','کاربر گزارش‌شده'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','بازبین آزمایشی'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd','گزارش‌دهنده نرخ آزمایشی')
on conflict(id) do nothing;

insert into public.listings(
 id,owner_id,category_id,title,offered_item,description,
 province_name,city_name,status,published_at,expires_at
) values
 ('b2000000-0000-4000-8000-000000000001',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  (select id from public.categories where slug='digital'),
  'آگهی آزمایشی گزارش الف','موبایل','توضیح آزمایشی الف',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000002',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'کفش زنانه در برابر کفش مردانه','کفش زنانه','کفش سالم همراه جعبه/کارتن؛ معاوضه با کفش مردانه.',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000003',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی نیازمند بررسی انسانی','کالای متفرقه','شرح آزمایشی آگهی برای بررسی انسانی.',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000004',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی آزمایشی گزارش د','خودرو','توضیح آزمایشی د',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000005',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی آزمایشی گزارش هـ','خودرو','توضیح آزمایشی هـ',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000006',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی آزمایشی گزارش و','خودرو','توضیح آزمایشی و',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),

 ('b2000000-0000-4000-8000-000000000007',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۷','خودرو','توضیح آزمایشی ۷',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000008',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۸','خودرو','توضیح آزمایشی ۸',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000009',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۹','خودرو','توضیح آزمایشی ۹',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000010',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۱۰','خودرو','توضیح آزمایشی ۱۰',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000011',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۱۱','خودرو','توضیح آزمایشی ۱۱',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b2000000-0000-4000-8000-000000000012',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'آگهی محدودیت نرخ ۱۲','خودرو','توضیح آزمایشی ۱۲',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days')

on conflict(id) do nothing;

do $$
begin
  if has_function_privilege('anon','public.submit_content_report(text,uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.list_my_content_reports()','EXECUTE')
     or has_function_privilege('anon','public.get_moderation_report_queue(integer)','EXECUTE')
     or has_function_privilege('anon','public.resolve_content_report(uuid,text,text,integer)','EXECUTE') then
    raise exception 'anon can execute a report or moderation RPC';
  end if;
  if has_table_privilege('authenticated','kala_private.content_reports','SELECT')
     or has_table_privilege('authenticated','kala_private.content_reports','INSERT')
     or has_table_privilege('authenticated','kala_private.ad_reviewers','SELECT') then
    raise exception 'authenticated can directly access private moderation tables';
  end if;
end $$;

-- User A submits a listing report. A report only enters a queue; it does not
-- automatically punish the owner or remove a listing.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.listing_report_id',
 public.submit_content_report(
  'listing','b2000000-0000-4000-8000-000000000003','sexualized_listing',
  'گزارش آزمایشی؛ نیازمند بررسی زمینه و متن'
 )::text,false);
select set_config('test.listing_report_duplicate',
 public.submit_content_report(
  'listing','b2000000-0000-4000-8000-000000000003','sexualized_listing',
  'کلیک تکراری'
 )::text,false);

reset session authorization;
do $$
declare n integer; s text; p text;
begin
  if current_setting('test.listing_report_id')<>current_setting('test.listing_report_duplicate') then
    raise exception 'Repeated report submission was not idempotent';
  end if;
  select count(*),max(status),max(priority) into n,s,p
  from kala_private.content_reports
  where id=current_setting('test.listing_report_id')::uuid;
  if n<>1 or s<>'pending' or p<>'high' then
    raise exception 'Sexualized listing report did not enter the high-priority review queue';
  end if;
  if (select status from public.listings where id='b2000000-0000-4000-8000-000000000003')<>'active' then
    raise exception 'A report alone must not automatically hide a listing';
  end if;
  if (select status from public.listings where id='b2000000-0000-4000-8000-000000000002')<>'active'
     or (select title from public.listings where id='b2000000-0000-4000-8000-000000000002')<>'کفش زنانه در برابر کفش مردانه' then
    raise exception 'A normal shoe-for-shoe exchange with a box must not be automatically flagged';
  end if;
end $$;

-- The actual two offer participants create an offer-scoped conversation.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.offer_id',public.submit_swap_offer(
 'b2000000-0000-4000-8000-000000000002',null,
 '[{"listing_id":"b2000000-0000-4000-8000-000000000001","giver":"proposer"},
   {"listing_id":"b2000000-0000-4000-8000-000000000002","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
)::text,false);
select set_config('test.conversation_id',
 public.open_offer_conversation(current_setting('test.offer_id')::uuid)::text,false);

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select set_config('test.message_id',
 public.send_conversation_message(
  current_setting('test.conversation_id')::uuid,
  'متن پیام آزمایشی که برای گزارش محتوای نامناسب ثبت می‌شود'
 )::text,false);

-- User A reports B's exact message. The report stores a restricted evidence snapshot.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.message_report_id',
 public.submit_content_report(
  'message',current_setting('test.message_id')::uuid,
  'fetish_or_sexualized_exchange','پیام دارای قرائن جنسی است؛ لطفاً زمینه بررسی شود.'
 )::text,false);

reset session authorization;
do $$
declare n integer; body text; priority text;
begin
  select count(*),max(r.context_snapshot->>'message_body'),max(r.priority)
    into n,body,priority
  from kala_private.content_reports r
  where r.id=current_setting('test.message_report_id')::uuid;
  if n<>1 or body<>'متن پیام آزمایشی که برای گزارش محتوای نامناسب ثبت می‌شود' or priority<>'high' then
    raise exception 'Message report did not preserve the exact message context privately';
  end if;
end $$;

-- A user outside the conversation cannot report or inspect the message.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.submit_content_report(
      'message',current_setting('test.message_id')::uuid,
      'unwanted_sexual_message','گزارش غیرعضو'
    );
    raise exception 'Non-member unexpectedly reported a private chat message';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.list_my_content_reports())<>0 then
    raise exception 'A third party can read another reporter''s report history';
  end if;
  begin
    perform * from public.get_moderation_report_queue(20);
    raise exception 'A non-moderator unexpectedly read the moderation queue';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A forged user_metadata role must not grant moderator access.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false,"user_metadata":{"role":"admin"}}',false);
do $forged_role_check$
begin
  begin
    perform * from public.get_moderation_report_queue(20);
    raise exception 'Editable user_metadata unexpectedly granted moderator access';
  exception when insufficient_privilege then null;
  end;
end $forged_role_check$;
reset session authorization;

-- Regular authenticated users cannot read or mutate reviewer assignments or audit history.
do $privilege_check$
begin
  if has_table_privilege('authenticated','kala_private.ad_reviewers','SELECT')
     or has_table_privilege('authenticated','kala_private.ad_reviewers','INSERT')
     or has_table_privilege('authenticated','kala_private.ad_reviewers','UPDATE')
     or has_table_privilege('authenticated','kala_private.ad_reviewers','DELETE') then
    raise exception 'Authenticated role unexpectedly has direct reviewer-table privileges';
  end if;
  if has_table_privilege('authenticated','kala_private.content_report_events','UPDATE')
     or has_table_privilege('authenticated','kala_private.content_report_events','DELETE') then
    raise exception 'Authenticated role unexpectedly has audit mutation privileges';
  end if;
  if has_function_privilege('authenticated','kala_private.is_enabled_moderator()','EXECUTE') then
    raise exception 'Authenticated role unexpectedly can invoke the private moderator predicate';
  end if;
end $privilege_check$;

-- Bootstrap a test reviewer as database owner, not through a client-facing API.
reset session authorization;
insert into kala_private.ad_reviewers(user_id,role,is_enabled)
values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','reviewer',true)
on conflict(user_id) do update set role='reviewer',is_enabled=true;

-- The moderator queue returns pending reports; resolving a message report hides
-- the live message body while preserving the original evidence snapshot.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
  select count(*) into n from public.get_moderation_report_queue(20);
  if n<2 then raise exception 'Moderator queue did not return pending listing and message reports'; end if;
end $$;
select public.resolve_content_report(
 current_setting('test.message_report_id')::uuid,'hide_message','پیام برای بررسی پنهان شد.',24
);

reset session authorization;
do $$
declare v_body text; v_snapshot text; v_hidden timestamptz;
begin
  select body,moderation_hidden_at into v_body,v_hidden
  from public.messages where id=current_setting('test.message_id')::uuid;
  select context_snapshot->>'message_body' into v_snapshot
  from kala_private.content_reports where id=current_setting('test.message_report_id')::uuid;
  if v_body<>'[این پیام به دلیل بررسی گزارش پنهان شده است]' or v_hidden is null then
    raise exception 'Moderator action did not hide the reported message';
  end if;
  if v_snapshot<>'متن پیام آزمایشی که برای گزارش محتوای نامناسب ثبت می‌شود' then
    raise exception 'Hiding the message destroyed its private evidence snapshot';
  end if;
end $$;

-- A second report can be submitted after the previous report has been resolved.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.restriction_report_id',
 public.submit_content_report(
  'message',current_setting('test.message_id')::uuid,
  'unwanted_sexual_message','گزارش دوم برای آزمون محدودیت چت'
 )::text,false);

-- User C (moderator) restricts B from sending chat messages for two hours.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
select public.resolve_content_report(
 current_setting('test.restriction_report_id')::uuid,'restrict_chat','محدودیت موقت برای آزمون.',2
);

-- The listing report can be actioned by pausing the listing.
select public.resolve_content_report(
 current_setting('test.listing_report_id')::uuid,'hide_listing','آگهی برای بررسی متوقف شد.',24
);
do $$
begin
  if (select status from public.listings where id='b2000000-0000-4000-8000-000000000003')<>'paused' then
    raise exception 'Moderator hide_listing action did not pause the reported listing';
  end if;
end $$;

-- The restriction is enforced at the database insert boundary, not just in UI.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.send_conversation_message(
      current_setting('test.conversation_id')::uuid,'پیام پس از محدودیت'
    );
    raise exception 'Restricted user unexpectedly sent a message';
  exception when raise_exception then
    if sqlerrm<>'Chat sending is temporarily restricted' then raise; end if;
  end;
end $$;

-- Audit rows cannot be edited or deleted after insertion.
reset session authorization;
do $audit_check$
begin
  begin
    update kala_private.content_report_events
    set metadata='{"tampered":true}'::jsonb
    where report_id=current_setting('test.message_report_id')::uuid;
    raise exception 'Content report audit event was unexpectedly updated';
  exception when sqlstate '55000' then null;
  end;
  begin
    delete from kala_private.content_report_events
    where report_id=current_setting('test.message_report_id')::uuid;
    raise exception 'Content report audit event was unexpectedly deleted';
  exception when sqlstate '55000' then null;
  end;
end $audit_check$;

-- A reporter can read only their own report status and not internal evidence.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer; s text;
begin
  select count(*),max(status) into n,s
  from public.list_my_content_reports()
  where report_id=current_setting('test.listing_report_id')::uuid;
  if n<>1 or s<>'action_taken' then
    raise exception 'Reporter cannot see the final status of their own report';
  end if;
end $$;
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',false);
select set_config('request.jwt.claims',
 '{"sub":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","role":"authenticated","is_anonymous":false}',false);
do $rate_limit_check$
declare v_listing uuid;
begin
  foreach v_listing in array array[
    'b2000000-0000-4000-8000-000000000007'::uuid,
    'b2000000-0000-4000-8000-000000000008'::uuid,
    'b2000000-0000-4000-8000-000000000009'::uuid,
    'b2000000-0000-4000-8000-000000000010'::uuid,
    'b2000000-0000-4000-8000-000000000011'::uuid
  ] loop
    perform public.submit_content_report('listing',v_listing,'other','آزمون محدودیت نرخ');
  end loop;
  begin
    perform public.submit_content_report(
      'listing','b2000000-0000-4000-8000-000000000012','other','گزارش ششم'
    );
    raise exception 'Report rate limit was not enforced';
  exception when raise_exception then
    if sqlerrm<>'Content report rate limit exceeded' then raise; end if;
  end;
end $rate_limit_check$;

-- Disabling a reviewer immediately removes queue access on the next request.
reset session authorization;
update kala_private.ad_reviewers set is_enabled=false
where user_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
do $disabled_check$
begin
  begin
    perform * from public.get_moderation_report_queue(20);
    raise exception 'Disabled moderator unexpectedly retained queue access';
  exception when insufficient_privilege then null;
  end;
end $disabled_check$;
reset session authorization;

select 'content reporting and safety tests passed' as result;
