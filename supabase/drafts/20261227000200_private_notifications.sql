-- DRAFT ONLY — NOT APPLIED TO ANY HOSTED SUPABASE PROJECT.
-- Private, recipient-scoped notifications derived only from trusted database events.
-- Depends on swap-offer engine, offer conversations, and user-blocking drafts.

begin;

create table if not exists kala_private.user_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in (
    'new_offer','counteroffer','offer_accepted','offer_rejected',
    'offer_withdrawn','offer_expired','offer_cancelled','offer_disputed',
    'offer_completed','new_message'
  )),
  offer_id uuid not null references public.swap_offers(id) on delete cascade,
  source_key text not null,
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz,
  unique (recipient_id, source_key)
);

create index if not exists user_notifications_recipient_timeline_idx
  on kala_private.user_notifications(recipient_id, created_at desc, id desc);
create index if not exists user_notifications_unread_idx
  on kala_private.user_notifications(recipient_id, created_at desc)
  where read_at is null;

alter table kala_private.user_notifications enable row level security;
revoke all on table kala_private.user_notifications from public, anon, authenticated;
grant usage on schema kala_private to authenticated;

-- Trigger-owned event fan-out. The recipient is derived from the offer row,
-- never from browser-supplied notification payloads. Blocked pairs are skipped.
create or replace function kala_private.notify_offer_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_proposer uuid;
  v_recipient uuid;
  v_kind text;
  v_source text := 'offer_event:' || new.id::text;
begin
  select o.proposer_id, o.recipient_id
    into v_proposer, v_recipient
  from public.swap_offers o
  where o.id = new.offer_id;

  if not found then return new; end if;

  v_kind := case new.event_type
    when 'created' then 'new_offer'
    when 'countered' then 'counteroffer'
    when 'accepted_by_party' then 'offer_accepted'
    when 'accepted' then 'offer_accepted'
    when 'rejected' then 'offer_rejected'
    when 'withdrawn' then 'offer_withdrawn'
    when 'expired' then 'offer_expired'
    when 'cancelled' then 'offer_cancelled'
    when 'disputed' then 'offer_disputed'
    when 'completed' then 'offer_completed'
    else null
  end;

  if v_kind is null then return new; end if;

  insert into kala_private.user_notifications(recipient_id, kind, offer_id, source_key)
  select party.user_id, v_kind, new.offer_id, v_source
  from (values (v_proposer), (v_recipient)) as party(user_id)
  where party.user_id is not null
    and (new.actor_id is null or party.user_id <> new.actor_id)
    and not exists (
      select 1 from kala_private.user_blocks b
      where (b.blocker_id = party.user_id and b.blocked_id = case when party.user_id=v_proposer then v_recipient else v_proposer end)
         or (b.blocker_id = case when party.user_id=v_proposer then v_recipient else v_proposer end and b.blocked_id = party.user_id)
    )
  on conflict (recipient_id, source_key) do nothing;

  return new;
end;
$function$;

alter function kala_private.notify_offer_event() owner to postgres;
revoke all on function kala_private.notify_offer_event() from public, anon, authenticated;
drop trigger if exists swap_offer_events_notify_insert on public.swap_offer_events;
create trigger swap_offer_events_notify_insert
after insert on public.swap_offer_events
for each row execute function kala_private.notify_offer_event();

-- A message notifies only the other member of the existing conversation.
-- Message content is deliberately never copied into the notification record.
create or replace function kala_private.notify_conversation_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_offer_id uuid;
  v_recipient uuid;
begin
  select c.offer_id into v_offer_id
  from public.conversations c
  where c.id = new.conversation_id;

  select cm.user_id into v_recipient
  from public.conversation_members cm
  where cm.conversation_id = new.conversation_id
    and cm.user_id <> new.sender_id
  order by cm.user_id
  limit 1;

  if v_offer_id is null or v_recipient is null then return new; end if;

  if exists (
    select 1 from kala_private.user_blocks b
    where (b.blocker_id = new.sender_id and b.blocked_id = v_recipient)
       or (b.blocker_id = v_recipient and b.blocked_id = new.sender_id)
  ) then
    return new;
  end if;

  insert into kala_private.user_notifications(recipient_id, kind, offer_id, source_key)
  values (v_recipient, 'new_message', v_offer_id, 'message:' || new.id::text)
  on conflict (recipient_id, source_key) do nothing;

  return new;
end;
$function$;

alter function kala_private.notify_conversation_message() owner to postgres;
revoke all on function kala_private.notify_conversation_message() from public, anon, authenticated;
drop trigger if exists messages_notify_insert on public.messages;
create trigger messages_notify_insert
after insert on public.messages
for each row execute function kala_private.notify_conversation_message();

create or replace function kala_private.list_my_notifications(p_limit integer default 30)
returns table(notification_id uuid, kind text, offer_id uuid, created_at timestamptz, read_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000', message='A permanent signed-in account is required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception using errcode='22023', message='Notification limit must be between 1 and 50';
  end if;

  return query
    select n.id, n.kind, n.offer_id, n.created_at, n.read_at
    from kala_private.user_notifications n
    where n.recipient_id = v_user
    order by n.created_at desc, n.id desc
    limit p_limit;
end;
$function$;

create or replace function kala_private.count_my_unread_notifications()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare v_count integer;
begin
  if auth.uid() is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000', message='A permanent signed-in account is required';
  end if;
  select count(*)::integer into v_count
  from kala_private.user_notifications n
  where n.recipient_id = auth.uid() and n.read_at is null;
  return coalesce(v_count, 0);
end;
$function$;

create or replace function kala_private.mark_my_notification_read(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare v_updated integer;
begin
  if auth.uid() is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000', message='A permanent signed-in account is required';
  end if;
  if p_notification_id is null then
    raise exception using errcode='22023', message='Invalid notification';
  end if;
  update kala_private.user_notifications n
  set read_at = coalesce(n.read_at, pg_catalog.now())
  where n.id = p_notification_id and n.recipient_id = auth.uid();
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$function$;

create or replace function kala_private.mark_all_my_notifications_read()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare v_updated integer;
begin
  if auth.uid() is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000', message='A permanent signed-in account is required';
  end if;
  update kala_private.user_notifications n
  set read_at = pg_catalog.now()
  where n.recipient_id = auth.uid() and n.read_at is null;
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$function$;

alter function kala_private.list_my_notifications(integer) owner to postgres;
alter function kala_private.count_my_unread_notifications() owner to postgres;
alter function kala_private.mark_my_notification_read(uuid) owner to postgres;
alter function kala_private.mark_all_my_notifications_read() owner to postgres;

revoke all on function kala_private.list_my_notifications(integer) from public, anon, authenticated;
revoke all on function kala_private.count_my_unread_notifications() from public, anon, authenticated;
revoke all on function kala_private.mark_my_notification_read(uuid) from public, anon, authenticated;
revoke all on function kala_private.mark_all_my_notifications_read() from public, anon, authenticated;
grant execute on function kala_private.list_my_notifications(integer) to authenticated;
grant execute on function kala_private.count_my_unread_notifications() to authenticated;
grant execute on function kala_private.mark_my_notification_read(uuid) to authenticated;
grant execute on function kala_private.mark_all_my_notifications_read() to authenticated;

create or replace function public.list_my_notifications(p_limit integer default 30)
returns table(notification_id uuid, kind text, offer_id uuid, created_at timestamptz, read_at timestamptz)
language sql
security invoker
set search_path = ''
as $function$ select * from kala_private.list_my_notifications(p_limit); $function$;

create or replace function public.count_my_unread_notifications()
returns integer
language sql
security invoker
set search_path = ''
as $function$ select kala_private.count_my_unread_notifications(); $function$;

create or replace function public.mark_my_notification_read(p_notification_id uuid)
returns boolean
language sql
security invoker
set search_path = ''
as $function$ select kala_private.mark_my_notification_read(p_notification_id); $function$;

create or replace function public.mark_all_my_notifications_read()
returns integer
language sql
security invoker
set search_path = ''
as $function$ select kala_private.mark_all_my_notifications_read(); $function$;

revoke all on function public.list_my_notifications(integer) from public, anon, authenticated;
revoke all on function public.count_my_unread_notifications() from public, anon, authenticated;
revoke all on function public.mark_my_notification_read(uuid) from public, anon, authenticated;
revoke all on function public.mark_all_my_notifications_read() from public, anon, authenticated;
grant execute on function public.list_my_notifications(integer) to authenticated;
grant execute on function public.count_my_unread_notifications() to authenticated;
grant execute on function public.mark_my_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_my_notifications_read() to authenticated;

commit;
