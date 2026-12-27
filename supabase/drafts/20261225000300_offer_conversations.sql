-- Draft only: private two-party conversations attached to barter offers.
-- Depends on phase1_core_schema.sql and 20261225000100_swap_offer_engine.sql.
-- No live Supabase schema or data is changed by committing this file.
begin;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null unique references public.swap_offers(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  joined_at timestamptz not null default pg_catalog.now(),
  primary key (conversation_id,user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists conversation_members_user_idx
  on public.conversation_members(user_id,conversation_id);
create index if not exists messages_conversation_timeline_idx
  on public.messages(conversation_id,created_at,id);
create index if not exists messages_sender_timeline_idx
  on public.messages(sender_id,created_at desc);

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

revoke all on table public.conversations,public.conversation_members,public.messages
  from public,anon,authenticated;
grant select on table public.conversations,public.conversation_members,public.messages
  to authenticated;
grant usage on schema kala_private to authenticated;

-- SECURITY DEFINER is confined to the private schema, uses an empty search_path,
-- and derives the actor only from the verified Supabase JWT.
create or replace function kala_private.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select auth.uid() is not null
    and auth.jwt() ->> 'is_anonymous' = 'false'
    and exists (
      select 1 from public.conversation_members m
      where m.conversation_id=p_conversation_id
        and m.user_id=auth.uid()
    );
$function$;

alter function kala_private.is_conversation_member(uuid) owner to postgres;
revoke all on function kala_private.is_conversation_member(uuid) from public,anon,authenticated;
grant execute on function kala_private.is_conversation_member(uuid) to authenticated;

create policy conversations_member_read
  on public.conversations for select to authenticated
  using (kala_private.is_conversation_member(id));

create policy conversation_members_member_read
  on public.conversation_members for select to authenticated
  using (kala_private.is_conversation_member(conversation_id));

create policy messages_member_read
  on public.messages for select to authenticated
  using (kala_private.is_conversation_member(conversation_id));

-- Creates a single conversation lazily when either actual offer participant opens it.
-- Both expected participants are inserted atomically; clients cannot add members.
create or replace function kala_private.open_offer_conversation(p_offer_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_anonymous text := auth.jwt() ->> 'is_anonymous';
  v_proposer_id uuid;
  v_recipient_id uuid;
  v_offer_status text;
  v_conversation_id uuid;
begin
  if v_user_id is null or v_is_anonymous is distinct from 'false' then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_user_id) then
    raise exception using errcode='28000',message='A complete account profile is required';
  end if;

  select o.proposer_id,o.recipient_id,o.status
    into v_proposer_id,v_recipient_id,v_offer_status
  from public.swap_offers o
  where o.id=p_offer_id
  for update;
  if not found or v_user_id not in (v_proposer_id,v_recipient_id) then
    raise exception using errcode='42501',message='Only offer participants can open this conversation';
  end if;
  if v_offer_status not in ('pending','countered','accepted','disputed') then
    raise exception using errcode='22023',message='Conversation is not open for this offer status';
  end if;

  insert into public.conversations(offer_id)
  values(p_offer_id)
  on conflict(offer_id) do nothing;

  select c.id into v_conversation_id
  from public.conversations c where c.offer_id=p_offer_id;

  insert into public.conversation_members(conversation_id,user_id)
  values
    (v_conversation_id,v_proposer_id),
    (v_conversation_id,v_recipient_id)
  on conflict(conversation_id,user_id) do nothing;

  return v_conversation_id;
end;
$function$;

alter function kala_private.open_offer_conversation(uuid) owner to postgres;
revoke all on function kala_private.open_offer_conversation(uuid) from public,anon,authenticated;
grant execute on function kala_private.open_offer_conversation(uuid) to authenticated;

-- Messages are append-only in v1. The sender is always auth.uid(); a client-supplied
-- sender ID is not accepted. Closed offers remain readable but become read-only.
create or replace function kala_private.send_conversation_message(
  p_conversation_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_anonymous text := auth.jwt() ->> 'is_anonymous';
  v_offer_id uuid;
  v_offer_status text;
  v_recent_count integer;
  v_message_id uuid;
begin
  if v_user_id is null or v_is_anonymous is distinct from 'false' then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_user_id) then
    raise exception using errcode='28000',message='A complete account profile is required';
  end if;
  if p_body is null or char_length(btrim(p_body)) not between 1 and 2000 then
    raise exception using errcode='22023',message='Message must contain 1 to 2000 characters';
  end if;

  -- Keep the lock order consistent with open_offer_conversation:
  -- offer row first, then conversation row. Locking these in opposite orders
  -- can deadlock when a participant opens a conversation while a message is sent.
  select c.offer_id into v_offer_id
  from public.conversations c
  where c.id=p_conversation_id;
  if not found then
    raise exception using errcode='42501',message='Conversation is not available to this user';
  end if;

  select o.status into v_offer_status
  from public.swap_offers o where o.id=v_offer_id for update;
  if not found or v_offer_status not in ('pending','countered','accepted','disputed') then
    raise exception using errcode='22023',message='This conversation is read-only';
  end if;

  perform 1 from public.conversations c
  where c.id=p_conversation_id
    and kala_private.is_conversation_member(c.id)
  for update;
  if not found then
    raise exception using errcode='42501',message='Conversation is not available to this user';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text,1)
  );
  select count(*) into v_recent_count
  from public.messages m
  where m.sender_id=v_user_id
    and m.created_at>pg_catalog.now()-interval '1 minute';
  if v_recent_count>=20 then
    raise exception using errcode='P0001',message='Message send rate limit exceeded';
  end if;

  insert into public.messages(conversation_id,sender_id,body)
  values(p_conversation_id,v_user_id,btrim(p_body))
  returning id into v_message_id;
  return v_message_id;
end;
$function$;

alter function kala_private.send_conversation_message(uuid,text) owner to postgres;
revoke all on function kala_private.send_conversation_message(uuid,text) from public,anon,authenticated;
grant execute on function kala_private.send_conversation_message(uuid,text) to authenticated;

create or replace function public.open_offer_conversation(p_offer_id uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.open_offer_conversation(p_offer_id);
$function$;

create or replace function public.send_conversation_message(
  p_conversation_id uuid,
  p_body text
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.send_conversation_message(p_conversation_id,p_body);
$function$;

revoke all on function public.open_offer_conversation(uuid) from public,anon,authenticated;
revoke all on function public.send_conversation_message(uuid,text) from public,anon,authenticated;
grant execute on function public.open_offer_conversation(uuid) to authenticated;
grant execute on function public.send_conversation_message(uuid,text) to authenticated;

commit;
