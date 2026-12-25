\set ON_ERROR_STOP on

-- Disposable PostgreSQL fixture only; run after barter-offer-engine.sql and
-- 20261225000300_offer_conversations.sql.
insert into public.listings(
 id,owner_id,category_id,title,offered_item,description,
 province_name,city_name,status,published_at,expires_at
) values
 ('b1000000-0000-4000-8000-000000000001',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  (select id from public.categories where slug='digital'),
  'دارایی چت الف','موبایل','آگهی آزمایشی چت الف',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('b1000000-0000-4000-8000-000000000002',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'دارایی چت ب','خودرو','آگهی آزمایشی چت ب',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days')
on conflict(id) do nothing;

do $$
begin
  if has_function_privilege('anon','public.open_offer_conversation(uuid)','EXECUTE')
     or has_function_privilege('anon','public.send_conversation_message(uuid,text)','EXECUTE') then
    raise exception 'anon can execute a conversation RPC';
  end if;
  if has_table_privilege('authenticated','public.conversations','INSERT')
     or has_table_privilege('authenticated','public.conversation_members','INSERT')
     or has_table_privilege('authenticated','public.messages','INSERT')
     or has_table_privilege('authenticated','public.messages','UPDATE')
     or has_table_privilege('authenticated','public.messages','DELETE') then
    raise exception 'authenticated retains direct write access to conversation tables';
  end if;
  if not has_table_privilege('authenticated','public.messages','SELECT') then
    raise exception 'authenticated cannot read authorized conversation messages';
  end if;
end $$;

-- User A creates an offer and lazily opens the conversation. Reopening is idempotent.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.offer_id',public.submit_swap_offer(
 'b1000000-0000-4000-8000-000000000002',null,
 '[{"listing_id":"b1000000-0000-4000-8000-000000000001","giver":"proposer"},
   {"listing_id":"b1000000-0000-4000-8000-000000000002","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
)::text,false);
select set_config('test.conversation_id',
 public.open_offer_conversation(current_setting('test.offer_id')::uuid)::text,false);
select set_config('test.conversation_id_again',
 public.open_offer_conversation(current_setting('test.offer_id')::uuid)::text,false);
select set_config('test.message_id',
 public.send_conversation_message(current_setting('test.conversation_id')::uuid,'سلام، برای معاوضه آماده‌ام.')::text,false);

do $$
begin
  if current_setting('test.conversation_id')<>current_setting('test.conversation_id_again') then
    raise exception 'Opening the same offer created multiple conversations';
  end if;
  if current_setting('test.message_id') is null then
    raise exception 'Message RPC did not return an ID';
  end if;
end $$;

-- Direct INSERT is denied even to a conversation member.
do $$
begin
  begin
    insert into public.messages(conversation_id,sender_id,body)
    values(current_setting('test.conversation_id')::uuid,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','دور زدن RPC');
    raise exception 'Direct message INSERT unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Sender can read their own message and both expected member rows.
do $$
declare n integer;
begin
  select count(*) into n from public.messages
  where conversation_id=current_setting('test.conversation_id')::uuid;
  if n<>1 then raise exception 'Sender cannot read their message'; end if;
  select count(*) into n from public.conversation_members
  where conversation_id=current_setting('test.conversation_id')::uuid;
  if n<>2 then raise exception 'Conversation must contain exactly the two offer parties'; end if;
end $$;

-- User B opens the same conversation and can read A's message.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select set_config('test.conversation_id_b',
 public.open_offer_conversation(current_setting('test.offer_id')::uuid)::text,false);
do $$
declare n integer;
begin
  if current_setting('test.conversation_id_b')<>current_setting('test.conversation_id') then
    raise exception 'Second party did not receive the existing conversation';
  end if;
  select count(*) into n from public.messages
  where conversation_id=current_setting('test.conversation_id')::uuid;
  if n<>1 then raise exception 'Second party cannot read the conversation message'; end if;
end $$;
select public.send_conversation_message(current_setting('test.conversation_id')::uuid,'سلام، جزئیات پیشنهاد را بررسی می‌کنم.');

-- Third party C is permanently signed in, but cannot open, read, or send in A/B's chat.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
  begin
    perform public.open_offer_conversation(current_setting('test.offer_id')::uuid);
    raise exception 'Third party unexpectedly opened a conversation';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.conversations
  where id=current_setting('test.conversation_id')::uuid;
  if n<>0 then raise exception 'Third party can read a conversation'; end if;
  select count(*) into n from public.messages
  where conversation_id=current_setting('test.conversation_id')::uuid;
  if n<>0 then raise exception 'Third party can read messages'; end if;
  begin
    perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,'پیام غیرمجاز');
    raise exception 'Third party unexpectedly sent a message';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Anonymous Auth is not accepted even though its Postgres role is authenticated.
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":true}',false);
do $$
begin
  begin
    perform public.open_offer_conversation(current_setting('test.offer_id')::uuid);
    raise exception 'Anonymous Auth unexpectedly opened a conversation';
  exception when sqlstate '28000' then null;
  end;
end $$;

-- Invalid message bodies are rejected server-side.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,'   ');
    raise exception 'Blank message unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,pg_catalog.repeat('x',2001));
    raise exception 'Oversized message unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- Exactly 20 messages per minute are allowed per sender; the next is rejected.
do $$
declare i integer;
begin
  for i in 1..19 loop
    perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,'پیام آزمایشی');
  end loop;
  begin
    perform public.send_conversation_message(current_setting('test.conversation_id')::uuid,'پیام بیست‌ویکم');
    raise exception 'Message send rate limit was not enforced';
  exception when raise_exception then
    if sqlerrm<>'Message send rate limit exceeded' then raise; end if;
  end;
end $$;
reset session authorization;

do $$
declare n integer;
begin
  select count(*) into n from public.messages
  where conversation_id=current_setting('test.conversation_id')::uuid;
  if n<>21 then raise exception 'Expected 21 total messages from both parties, got %',n; end if;
end $$;

select 'offer conversation access tests passed' as result;
