\set ON_ERROR_STOP on

-- Disposable PostgreSQL integration test only.
-- Run after phase1_core_schema.sql, 20261222001000_atomic_listing_draft.sql,
-- and 20261225000100_swap_offer_engine.sql in a clean local/test database.

insert into auth.users (id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')
on conflict (id) do nothing;

insert into public.profiles (id,display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','کاربر الف'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','کاربر ب'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','کاربر ج')
on conflict (id) do nothing;

insert into public.listings (
 id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at
) values
 ('44444444-4444-4444-8444-444444444444','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  (select id from public.categories where slug='vehicles'),'خودرو الف','خودرو','شرح کافی برای تست','خوزستان','اهواز','active',pg_catalog.now()),
 ('55555555-5555-4555-8555-555555555555','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='real-estate'),'زمین ب','زمین','شرح کافی برای تست','خوزستان','مسجدسلیمان','active',pg_catalog.now()),
 ('66666666-6666-4666-8666-666666666666','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='agriculture-industry'),'تجهیزات ب','تجهیزات','شرح کافی برای تست','خوزستان','لالی','active',pg_catalog.now()),
 ('77777777-7777-4777-8777-777777777777','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  (select id from public.categories where slug='digital'),'موبایل الف','موبایل','شرح کافی برای تست','خوزستان','اهواز','active',pg_catalog.now()),
 ('88888888-8888-4888-8888-888888888888','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  (select id from public.categories where slug='home-appliances'),'یخچال ب','یخچال','شرح کافی برای تست','خوزستان','لالی','active',pg_catalog.now())
on conflict (id) do nothing;

do $$
begin
 if has_function_privilege('anon','public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz)','EXECUTE')
    or has_function_privilege('anon','public.accept_swap_offer(uuid)','EXECUTE')
    or has_function_privilege('anon','public.complete_swap_offer(uuid)','EXECUTE')
    or has_function_privilege('anon','public.reject_swap_offer(uuid)','EXECUTE')
    or has_function_privilege('anon','public.withdraw_swap_offer(uuid)','EXECUTE')
    or has_function_privilege('anon','public.expire_swap_offer(uuid)','EXECUTE') then
   raise exception 'anon unexpectedly has offer RPC execution';
 end if;
 if has_table_privilege('authenticated','public.swap_offers','INSERT')
    or has_table_privilege('authenticated','public.swap_offer_versions','INSERT')
    or has_table_privilege('authenticated','public.swap_offer_items','INSERT')
    or has_table_privilege('authenticated','public.swap_offer_acceptances','INSERT')
    or has_table_privilege('authenticated','public.swap_offer_completions','INSERT')
    or has_table_privilege('authenticated','public.swap_offer_cancellations','INSERT') then
   raise exception 'authenticated unexpectedly has direct offer table INSERT';
 end if;
end $$;

-- Cash terms must explicitly identify the payer; missing JSON keys must fail closed.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.submit_swap_offer(
      '55555555-5555-4555-8555-555555555555',null,
      '[{"listing_id":"44444444-4444-4444-8444-444444444444","giver":"proposer"},
        {"listing_id":"55555555-5555-4555-8555-555555555555","giver":"recipient"}]'::jsonb,
      '{"amount_minor":250000000}'::jsonb,
      pg_catalog.now()+interval '2 days'
    );
    raise exception 'Cash terms without payer_side were unexpectedly accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.submit_swap_offer(
      '55555555-5555-4555-8555-555555555555',null,
      '[{"listing_id":"44444444-4444-4444-8444-444444444444","giver":"proposer"},
        {"listing_id":"55555555-5555-4555-8555-555555555555","giver":"recipient"}]'::jsonb,
      '{"payer_side":"proposer"}'::jsonb,
      pg_catalog.now()+interval '2 days'
    );
    raise exception 'Cash terms without an amount were unexpectedly accepted';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- A creates a two-sided offer with explicit cash direction.
select public.submit_swap_offer(
 '55555555-5555-4555-8555-555555555555',
 null,
 '[{"listing_id":"44444444-4444-4444-8444-444444444444","giver":"proposer"},
   {"listing_id":"55555555-5555-4555-8555-555555555555","giver":"recipient"}]'::jsonb,
 '{"payer_side":"proposer","amount_minor":250000000}'::jsonb,
 pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.offer_id', :'offer_id', false);

do $$
declare n integer;
begin
 select count(*) into n from public.swap_offer_versions
 where offer_id=current_setting('test.offer_id')::uuid;
 if n<>1 then raise exception 'Initial offer must create version 1'; end if;
 select count(*) into n from public.swap_offer_items i
 join public.swap_offer_versions v on v.id=i.version_id
 where v.offer_id=current_setting('test.offer_id')::uuid;
 if n<>2 then raise exception 'Expected two offer items'; end if;
 select count(*) into n from public.swap_offer_cash_terms c
 join public.swap_offer_versions v on v.id=c.version_id
 where v.offer_id=current_setting('test.offer_id')::uuid
   and c.payer_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
   and c.payee_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
   and c.amount_minor=250000000;
 if n<>1 then raise exception 'Cash direction or amount is incorrect'; end if;
end $$;

reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);

-- B counteroffers with an additional asset; version 1 remains immutable.
select public.submit_swap_offer(
 null,
 current_setting('test.offer_id')::uuid,
 '[{"listing_id":"44444444-4444-4444-8444-444444444444","giver":"proposer"},
   {"listing_id":"55555555-5555-4555-8555-555555555555","giver":"recipient"},
   {"listing_id":"66666666-6666-4666-8666-666666666666","giver":"recipient"}]'::jsonb,
 null,
 pg_catalog.now()+interval '1 day'
);
do $$
declare n integer; s text;
begin
 select count(*) into n from public.swap_offer_versions
 where offer_id=current_setting('test.offer_id')::uuid;
 if n<>2 then raise exception 'Counteroffer must append version 2'; end if;
 select status into s from public.swap_offer_versions
 where offer_id=current_setting('test.offer_id')::uuid and version_no=1;
 if s<>'superseded' then raise exception 'Previous version must be superseded, not overwritten'; end if;
end $$;

-- A's first acceptance is not final and does not reserve anything.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer(current_setting('test.offer_id')::uuid) as first_accept;
reset session authorization;
do $$
declare s text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.offer_id')::uuid;
 if s<>'countered' then raise exception 'One-sided acceptance must not finalize offer'; end if;
 select count(*) into n from kala_private.swap_offer_listing_locks
 where offer_id=current_setting('test.offer_id')::uuid;
 if n<>0 then raise exception 'Listings must not lock after one-sided acceptance'; end if;
end $$;

-- B's acceptance completes the agreement and atomically reserves all three assets.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer(current_setting('test.offer_id')::uuid) as second_accept;
reset session authorization;
do $$
declare s text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.offer_id')::uuid;
 if s<>'accepted' then raise exception 'Two-sided acceptance must set accepted'; end if;
 select count(*) into n from kala_private.swap_offer_listing_locks
 where offer_id=current_setting('test.offer_id')::uuid;
 if n<>3 then raise exception 'All three listings must be locked'; end if;
 select count(*) into n from public.listings
 where id in ('44444444-4444-4444-8444-444444444444',
              '55555555-5555-4555-8555-555555555555',
              '66666666-6666-4666-8666-666666666666')
   and status='reserved';
 if n<>3 then raise exception 'All three listings must become reserved'; end if;
end $$;

-- Completion requires both independent confirmations; only the second closes it.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.complete_swap_offer(current_setting('test.offer_id')::uuid);
reset session authorization;
do $$
declare s text;
begin
 select status into s from public.swap_offers where id=current_setting('test.offer_id')::uuid;
 if s<>'accepted' then raise exception 'One completion confirmation must not close the trade'; end if;
end $$;

-- Simulate an invariant breach: completion must refuse to proceed with a missing lock.
reset session authorization;
delete from kala_private.swap_offer_listing_locks
where offer_id=current_setting('test.offer_id')::uuid
  and listing_id='44444444-4444-4444-8444-444444444444';
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.complete_swap_offer(current_setting('test.offer_id')::uuid);
    raise exception 'Completion unexpectedly succeeded with a missing active listing lock';
  exception when sqlstate '23514' then null;
  end;
end $$;
reset session authorization;
insert into kala_private.swap_offer_listing_locks(listing_id,offer_id,version_id)
select '44444444-4444-4444-8444-444444444444'::uuid,
       o.id,v.id
from public.swap_offers o
join public.swap_offer_versions v on v.offer_id=o.id and v.version_no=2
where o.id=current_setting('test.offer_id')::uuid;

set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select public.complete_swap_offer(current_setting('test.offer_id')::uuid);
reset session authorization;
do $$
declare s text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.offer_id')::uuid;
 if s<>'completed' then raise exception 'Two confirmations must complete the trade'; end if;
 select count(*) into n from kala_private.swap_offer_listing_locks
 where offer_id=current_setting('test.offer_id')::uuid;
 if n<>0 then raise exception 'Completion must release all listing locks'; end if;
 select count(*) into n from public.listings
 where id in ('44444444-4444-4444-8444-444444444444',
              '55555555-5555-4555-8555-555555555555',
              '66666666-6666-4666-8666-666666666666')
   and status='completed';
 if n<>3 then raise exception 'All involved listings must become completed'; end if;
 select count(*) into n from public.swap_offer_completions
 where version_id=(select id from public.swap_offer_versions
   where offer_id=current_setting('test.offer_id')::uuid and version_no=2);
 if n<>2 then raise exception 'Both completion confirmations must be readable by the parties'; end if;
end $$;

-- Offer creator may withdraw their own open proposal; the recipient may not.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '88888888-8888-4888-8888-888888888888',null,
 '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
   {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.withdraw_offer_id', :'offer_id', false);
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
begin
  begin
    perform public.withdraw_swap_offer(current_setting('test.withdraw_offer_id')::uuid);
    raise exception 'Recipient unexpectedly withdrew the proposer-owned offer';
  exception when sqlstate '22023' then null;
  end;
end $$;
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.withdraw_swap_offer(current_setting('test.withdraw_offer_id')::uuid);
reset session authorization;
do $$
declare s text; v text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.withdraw_offer_id')::uuid;
 select status into v from public.swap_offer_versions where offer_id=current_setting('test.withdraw_offer_id')::uuid;
 select count(*) into n from kala_private.swap_offer_listing_locks where offer_id=current_setting('test.withdraw_offer_id')::uuid;
 if s<>'withdrawn' or v<>'withdrawn' or n<>0 then
   raise exception 'Withdrawal did not close the open proposal cleanly';
 end if;
end $$;

-- Only the non-creator party may reject the current open version.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '88888888-8888-4888-8888-888888888888',null,
 '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
   {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.reject_offer_id', :'offer_id', false);
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select public.reject_swap_offer(current_setting('test.reject_offer_id')::uuid);
reset session authorization;
do $$
declare s text; v text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.reject_offer_id')::uuid;
 select status into v from public.swap_offer_versions where offer_id=current_setting('test.reject_offer_id')::uuid;
 select count(*) into n from kala_private.swap_offer_listing_locks where offer_id=current_setting('test.reject_offer_id')::uuid;
 if s<>'rejected' or v<>'rejected' or n<>0 then
   raise exception 'Rejection did not close the open proposal cleanly';
 end if;
end $$;

-- Accepted trade cancellation requires both parties and restores the reserved assets.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '88888888-8888-4888-8888-888888888888',null,
 '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
   {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.cancel_offer_id', :'offer_id', false);
select public.accept_swap_offer(current_setting('test.cancel_offer_id')::uuid);
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer(current_setting('test.cancel_offer_id')::uuid);
select public.cancel_swap_offer(current_setting('test.cancel_offer_id')::uuid);
select public.cancel_swap_offer(current_setting('test.cancel_offer_id')::uuid);
reset session authorization;
do $$
declare s text; n integer; e integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.cancel_offer_id')::uuid;
 select count(*) into n from kala_private.swap_offer_listing_locks
 where offer_id=current_setting('test.cancel_offer_id')::uuid;
 if s<>'accepted' or n<>2 then
   raise exception 'One-sided cancellation must preserve accepted state and listing locks';
 end if;
 select count(*) into e from public.swap_offer_events
 where offer_id=current_setting('test.cancel_offer_id')::uuid
   and details->>'cancellation_state'='awaiting_other_party';
 if e<>1 then raise exception 'Repeated cancellation clicks must not duplicate audit events'; end if;
end $$;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.cancel_swap_offer(current_setting('test.cancel_offer_id')::uuid);
reset session authorization;
do $$
declare s text; v text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.cancel_offer_id')::uuid;
 select status into v from public.swap_offer_versions where offer_id=current_setting('test.cancel_offer_id')::uuid;
 select count(*) into n from kala_private.swap_offer_listing_locks
 where offer_id=current_setting('test.cancel_offer_id')::uuid;
 if s<>'cancelled' or v<>'cancelled' or n<>0 then
   raise exception 'Bilateral cancellation must close the offer and release locks';
 end if;
 select count(*) into n from public.listings
 where id in ('77777777-7777-4777-8777-777777777777','88888888-8888-4888-8888-888888888888')
   and status='active';
 if n<>2 then raise exception 'Bilateral cancellation must restore eligible listings'; end if;
end $$;

-- Expiry is enforced by a participant-triggered RPC even if no cleanup job has run.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '88888888-8888-4888-8888-888888888888',null,
 '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
   {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.expire_offer_id', :'offer_id', false);
reset session authorization;
update public.swap_offers set expires_at=pg_catalog.now()-interval '1 minute'
where id=current_setting('test.expire_offer_id')::uuid;
update public.swap_offer_versions set response_expires_at=pg_catalog.now()-interval '1 minute'
where offer_id=current_setting('test.expire_offer_id')::uuid;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.expire_swap_offer(current_setting('test.expire_offer_id')::uuid);
select public.expire_swap_offer(current_setting('test.expire_offer_id')::uuid);
reset session authorization;
do $$
declare s text; v text; n integer;
begin
 select status into s from public.swap_offers where id=current_setting('test.expire_offer_id')::uuid;
 select status into v from public.swap_offer_versions where offer_id=current_setting('test.expire_offer_id')::uuid;
 select count(*) into n from public.swap_offer_events
 where offer_id=current_setting('test.expire_offer_id')::uuid and event_type='expired';
 if s<>'expired' or v<>'expired' or n<>1 then
   raise exception 'Expired offer must close exactly once';
 end if;
end $$;

-- User C, who is not a party, cannot read the offer or its children.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
 select count(*) into n from public.swap_offers
 where id=current_setting('test.offer_id')::uuid;
 if n<>0 then raise exception 'Unrelated user can read an offer'; end if;
 select count(*) into n from public.swap_offer_versions v
 where v.offer_id=current_setting('test.offer_id')::uuid;
 if n<>0 then raise exception 'Unrelated user can read offer versions'; end if;
 select count(*) into n from public.swap_offer_cancellations
 where version_id=(select id from public.swap_offer_versions
   where offer_id=current_setting('test.cancel_offer_id')::uuid and version_no=1);
 if n<>0 then raise exception 'Unrelated user can read cancellation confirmations'; end if;
end $$;

reset session authorization;

-- Anonymous Auth users have the authenticated database role but must not perform barter actions.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims',
 '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.submit_swap_offer(
 '88888888-8888-4888-8888-888888888888',null,
 '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
   {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
select set_config('test.anonymous_offer_id', :'offer_id', false);
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
select set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);
select set_config('request.jwt.claims',
 '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":true}',false);
do $anon$
begin
  begin
    perform public.accept_swap_offer(current_setting('test.anonymous_offer_id')::uuid);
    raise exception 'Anonymous Auth unexpectedly accepted a barter offer';
  exception when sqlstate '28000' then null;
  end;
  begin
    perform public.submit_swap_offer(
      '88888888-8888-4888-8888-888888888888',null,
      '[{"listing_id":"77777777-7777-4777-8777-777777777777","giver":"proposer"},
        {"listing_id":"88888888-8888-4888-8888-888888888888","giver":"recipient"}]'::jsonb,
      null,pg_catalog.now()+interval '2 days'
    );
    raise exception 'Anonymous Auth unexpectedly created a barter offer';
  exception when sqlstate '28000' then null;
  end;
end $anon$;
reset session authorization;

select 'Barter offer engine SQL integration tests passed.' as result;
