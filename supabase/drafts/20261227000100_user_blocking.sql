-- DRAFT ONLY — NOT APPLIED TO ANY HOSTED SUPABASE PROJECT.
-- Unilateral user blocking with server-side enforcement for new offers,
-- counteroffers and messages. Depends on phase1_core_schema.sql,
-- 20261225000100_swap_offer_engine.sql and 20261225000300_offer_conversations.sql.

begin;
create table if not exists kala_private.user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (blocker_id,blocked_id),
  constraint user_blocks_no_self check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on kala_private.user_blocks(blocked_id,blocker_id);
alter table kala_private.user_blocks enable row level security;
revoke all on table kala_private.user_blocks from public,anon,authenticated;
grant usage on schema kala_private to authenticated;

create or replace function kala_private.lock_user_pair(p_user_a uuid,p_user_b uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
declare v_pair text;
begin
  if p_user_a is null or p_user_b is null or p_user_a=p_user_b then
    raise exception using errcode='22023',message='Invalid user pair';
  end if;
  v_pair := least(p_user_a::text,p_user_b::text)||':'||greatest(p_user_a::text,p_user_b::text);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_pair,913));
end;
$function$;
alter function kala_private.lock_user_pair(uuid,uuid) owner to postgres;
revoke all on function kala_private.lock_user_pair(uuid,uuid) from public,anon,authenticated;

create or replace function kala_private.assert_users_not_blocked(p_user_a uuid,p_user_b uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  if exists (select 1 from kala_private.user_blocks b
    where (b.blocker_id=p_user_a and b.blocked_id=p_user_b)
       or (b.blocker_id=p_user_b and b.blocked_id=p_user_a)) then
    raise exception using errcode='42501',message='This interaction is unavailable';
  end if;
end;
$function$;
alter function kala_private.assert_users_not_blocked(uuid,uuid) owner to postgres;
revoke all on function kala_private.assert_users_not_blocked(uuid,uuid) from public,anon,authenticated;

create or replace function kala_private.block_user(p_blocked_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $function$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false'
     or not exists(select 1 from public.profiles p where p.id=v_actor) then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if p_blocked_id is null or p_blocked_id=v_actor
     or not exists(select 1 from public.profiles p where p.id=p_blocked_id) then
    raise exception using errcode='22023',message='Invalid user to block';
  end if;
  perform kala_private.lock_user_pair(v_actor,p_blocked_id);
  insert into kala_private.user_blocks(blocker_id,blocked_id)
  values(v_actor,p_blocked_id) on conflict(blocker_id,blocked_id) do nothing;
  return true;
end;
$function$;
alter function kala_private.block_user(uuid) owner to postgres;
revoke all on function kala_private.block_user(uuid) from public,anon,authenticated;
grant execute on function kala_private.block_user(uuid) to authenticated;

create or replace function kala_private.unblock_user(p_blocked_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $function$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if p_blocked_id is null or p_blocked_id=v_actor then
    raise exception using errcode='22023',message='Invalid user to unblock';
  end if;
  perform kala_private.lock_user_pair(v_actor,p_blocked_id);
  delete from kala_private.user_blocks where blocker_id=v_actor and blocked_id=p_blocked_id;
  return found;
end;
$function$;
alter function kala_private.unblock_user(uuid) owner to postgres;
revoke all on function kala_private.unblock_user(uuid) from public,anon,authenticated;
grant execute on function kala_private.unblock_user(uuid) to authenticated;

create or replace function kala_private.list_my_blocked_users()
returns table(blocked_user_id uuid,blocked_at timestamptz)
language sql stable security definer set search_path = ''
as $function$
  select b.blocked_id,b.created_at from kala_private.user_blocks b
  where b.blocker_id=auth.uid() and auth.jwt() ->> 'is_anonymous'='false'
  order by b.created_at desc limit 500;
$function$;
alter function kala_private.list_my_blocked_users() owner to postgres;
revoke all on function kala_private.list_my_blocked_users() from public,anon,authenticated;
grant execute on function kala_private.list_my_blocked_users() to authenticated;

create or replace function kala_private.enforce_offer_block_status()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  perform kala_private.lock_user_pair(new.proposer_id,new.recipient_id);
  perform kala_private.assert_users_not_blocked(new.proposer_id,new.recipient_id);
  return new;
end;
$function$;
alter function kala_private.enforce_offer_block_status() owner to postgres;
revoke all on function kala_private.enforce_offer_block_status() from public,anon,authenticated;
drop trigger if exists swap_offers_block_guard_insert on public.swap_offers;
create trigger swap_offers_block_guard_insert before insert on public.swap_offers
for each row execute function kala_private.enforce_offer_block_status();
drop trigger if exists swap_offers_block_guard_counter on public.swap_offers;
create trigger swap_offers_block_guard_counter
before update of current_version_no on public.swap_offers
for each row when (new.current_version_no is distinct from old.current_version_no)
execute function kala_private.enforce_offer_block_status();

create or replace function kala_private.enforce_message_block_status()
returns trigger language plpgsql security definer set search_path = ''
as $function$
declare v_other_user uuid;
begin
  select cm.user_id into v_other_user from public.conversation_members cm
  where cm.conversation_id=new.conversation_id and cm.user_id<>new.sender_id limit 1;
  if v_other_user is null then
    raise exception using errcode='42501',message='Conversation is unavailable';
  end if;
  perform kala_private.lock_user_pair(new.sender_id,v_other_user);
  perform kala_private.assert_users_not_blocked(new.sender_id,v_other_user);
  return new;
end;
$function$;
alter function kala_private.enforce_message_block_status() owner to postgres;
revoke all on function kala_private.enforce_message_block_status() from public,anon,authenticated;
drop trigger if exists messages_block_guard_insert on public.messages;
create trigger messages_block_guard_insert before insert on public.messages
for each row execute function kala_private.enforce_message_block_status();

create or replace function public.block_user(p_blocked_id uuid)
returns boolean language sql security invoker set search_path = ''
as $function$ select kala_private.block_user(p_blocked_id); $function$;
create or replace function public.unblock_user(p_blocked_id uuid)
returns boolean language sql security invoker set search_path = ''
as $function$ select kala_private.unblock_user(p_blocked_id); $function$;
create or replace function public.list_my_blocked_users()
returns table(blocked_user_id uuid,blocked_at timestamptz)
language sql security invoker set search_path = ''
as $function$ select * from kala_private.list_my_blocked_users(); $function$;
revoke all on function public.block_user(uuid) from public,anon,authenticated;
revoke all on function public.unblock_user(uuid) from public,anon,authenticated;
revoke all on function public.list_my_blocked_users() from public,anon,authenticated;
grant execute on function public.block_user(uuid) to authenticated;
grant execute on function public.unblock_user(uuid) to authenticated;
grant execute on function public.list_my_blocked_users() to authenticated;

-- Resolve the owner server-side from an active listing. The owner's UUID is
-- never added to the public listing projection or supplied by the browser.
create or replace function kala_private.block_listing_owner(p_listing_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_owner uuid;
begin
  if v_actor is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false'
     or not exists(select 1 from public.profiles p where p.id=v_actor) then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if p_listing_id is null then
    raise exception using errcode='22023',message='Invalid listing';
  end if;
  select l.owner_id into v_owner
  from public.listings l
  where l.id=p_listing_id and l.status='active';
  if v_owner is null then
    raise exception using errcode='22023',message='Invalid listing';
  end if;
  perform kala_private.block_user(v_owner);
  return true;
end;
$function$;
alter function kala_private.block_listing_owner(uuid) owner to postgres;
revoke all on function kala_private.block_listing_owner(uuid) from public,anon,authenticated;
grant execute on function kala_private.block_listing_owner(uuid) to authenticated;

create or replace function public.block_listing_owner(p_listing_id uuid)
returns boolean language sql security invoker set search_path = ''
as $function$ select kala_private.block_listing_owner(p_listing_id); $function$;
revoke all on function public.block_listing_owner(uuid) from public,anon,authenticated;
grant execute on function public.block_listing_owner(uuid) to authenticated;

commit;
