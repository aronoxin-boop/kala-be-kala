\set ON_ERROR_STOP on

-- Disposable PostgreSQL fixture only; run after phase1_core_schema.sql and
-- 20261225000200_listing_contact_access.sql.
insert into auth.users(id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')
on conflict(id) do nothing;

insert into public.profiles(id,display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','کاربر الف'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','کاربر ب'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','کاربر ناشناس')
on conflict(id) do nothing;

insert into public.listings(
 id,owner_id,category_id,title,offered_item,description,
 province_name,city_name,status,published_at,expires_at
) values
 ('a1000000-0000-4000-8000-000000000001',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='digital'),
  'گوشی برای معاوضه','گوشی هوشمند','آگهی فعال آزمایشی برای تست شماره تماس',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('a1000000-0000-4000-8000-000000000002',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='vehicles'),
  'خودرو متوقف','خودرو','آگهی متوقف آزمایشی برای تست شماره تماس',
  'خوزستان','اهواز','paused',pg_catalog.now(),pg_catalog.now()+interval '3 days'),
 ('a1000000-0000-4000-8000-000000000003',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='real-estate'),
  'زمین منقضی','زمین','آگهی منقضی آزمایشی برای تست شماره تماس',
  'خوزستان','اهواز','active',pg_catalog.now(),pg_catalog.now()-interval '1 minute')
on conflict(id) do nothing;

do $$
begin
  if has_function_privilege('anon','public.get_listing_contact(uuid)','EXECUTE')
     or has_function_privilege('anon','public.set_listing_contact(uuid,text)','EXECUTE') then
    raise exception 'anon can execute a contact RPC';
  end if;
  if has_table_privilege('authenticated','kala_private.listing_contacts','SELECT')
     or has_table_privilege('authenticated','kala_private.contact_reveal_events','SELECT')
     or has_table_privilege('authenticated','kala_private.listing_contacts','INSERT') then
    raise exception 'authenticated can access private contact tables directly';
  end if;
  if not has_function_privilege('authenticated','public.get_listing_contact(uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.set_listing_contact(uuid,text)','EXECUTE') then
    raise exception 'authenticated contact RPC grants are missing';
  end if;
end $$;

-- The listing owner stores a normalized number through the owner-only RPC.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select public.set_listing_contact(
 'a1000000-0000-4000-8000-000000000001','+989121234567'
);
reset session authorization;

-- A permanent account can reveal one active listing's contact after login.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.revealed_phone',coalesce(public.get_listing_contact('a1000000-0000-4000-8000-000000000001'),'__NULL__'),false);
do $$
begin
  if current_setting('test.revealed_phone') <> '+989121234567' then
    raise exception 'Permanent signed-in user did not receive the expected phone';
  end if;
end $$;

-- Owner cannot use the reveal endpoint to enumerate their own contact.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select set_config('test.owner_phone',coalesce(public.get_listing_contact('a1000000-0000-4000-8000-000000000001'),'__NULL__'),false);
reset session authorization;
do $$
begin
  if current_setting('test.owner_phone') <> '__NULL__' then
    raise exception 'Listing owner unexpectedly used the public reveal endpoint';
  end if;
end $$;

-- Anonymous Auth carries the authenticated database role, but must be rejected.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":true}',false);
do $$
begin
  begin
    perform public.get_listing_contact('a1000000-0000-4000-8000-000000000001');
    raise exception 'Anonymous Auth user unexpectedly viewed a contact';
  exception when sqlstate '28000' then null;
  end;
end $$;

-- Third party cannot overwrite another owner's contact number.
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.set_listing_contact(
      'a1000000-0000-4000-8000-000000000001','+989129998877');
    raise exception 'Third party unexpectedly changed the listing contact';
  exception when insufficient_privilege then null;
  end;
end $$;

-- A local-format phone number is rejected; only normalized E.164 is stored.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims',
 '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.set_listing_contact(
      'a1000000-0000-4000-8000-000000000001','09121234567');
    raise exception 'Unnormalized phone unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- No contact is revealed for paused or expired listings.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select set_config('test.paused_phone',coalesce(public.get_listing_contact('a1000000-0000-4000-8000-000000000002'),'__NULL__'),false);
select set_config('test.expired_phone',coalesce(public.get_listing_contact('a1000000-0000-4000-8000-000000000003'),'__NULL__'),false);
reset session authorization;
do $$
begin
  if current_setting('test.paused_phone') <> '__NULL__' or current_setting('test.expired_phone') <> '__NULL__' then
    raise exception 'Paused or expired listing contact was revealed';
  end if;
end $$;

-- Race-safe hourly quota: one prior reveal + 29 allowed = 30; the next is denied.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
declare i integer;
begin
  for i in 1..29 loop
    perform public.get_listing_contact('a1000000-0000-4000-8000-000000000001');
  end loop;
  begin
    perform public.get_listing_contact('a1000000-0000-4000-8000-000000000001');
    raise exception 'Contact reveal hourly quota was not enforced';
  exception when raise_exception then
    if sqlerrm <> 'Contact reveal rate limit exceeded' then raise; end if;
  end;
end $$;
reset session authorization;

do $$
declare n integer;
begin
  select count(*) into n from kala_private.contact_reveal_events
  where requester_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if n<>30 then raise exception 'Expected exactly 30 reveal audit events, got %',n; end if;
  if exists(select 1 from kala_private.contact_reveal_events where listing_id is null) then
    raise exception 'Contact reveal audit event has no listing';
  end if;
end $$;

select 'listing contact access tests passed' as result;
