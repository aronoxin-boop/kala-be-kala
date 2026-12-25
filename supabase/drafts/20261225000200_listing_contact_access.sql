-- Draft only: private listing contact storage and authenticated single-listing reveal.
-- Apply after phase1_core_schema.sql in the disposable SQL fixture.
-- This file has NOT been deployed to the connected Supabase project.
begin;

create table if not exists kala_private.listing_contacts (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  phone_e164 text not null
    check (phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists kala_private.contact_reveal_events (
  id bigint generated always as identity primary key,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  requested_at timestamptz not null default pg_catalog.now()
);

create index if not exists contact_reveal_events_requester_time_idx
  on kala_private.contact_reveal_events(requester_id, requested_at desc);
create index if not exists contact_reveal_events_listing_time_idx
  on kala_private.contact_reveal_events(listing_id, requested_at desc);

alter table kala_private.listing_contacts enable row level security;
alter table kala_private.contact_reveal_events enable row level security;

revoke all on table kala_private.listing_contacts,
  kala_private.contact_reveal_events from public, anon, authenticated;
grant usage on schema kala_private to authenticated;

-- Owners set or clear only the contact number for their own non-deleted listing.
create or replace function kala_private.set_listing_contact(
  p_listing_id uuid,
  p_phone_e164 text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_owner_id uuid;
  v_deleted_at timestamptz;
  v_is_anonymous text := auth.jwt() ->> 'is_anonymous';
begin
  if v_user_id is null or v_is_anonymous is distinct from 'false' then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_user_id) then
    raise exception using errcode='28000',message='A complete account profile is required';
  end if;

  select l.owner_id,l.deleted_at into v_owner_id,v_deleted_at
  from public.listings l where l.id=p_listing_id for update;
  if not found or v_owner_id<>v_user_id or v_deleted_at is not null then
    raise exception using errcode='42501',message='Listing contact cannot be changed';
  end if;

  if p_phone_e164 is null then
    delete from kala_private.listing_contacts c where c.listing_id=p_listing_id;
    return true;
  end if;
  if p_phone_e164 !~ '^\\+[1-9][0-9]{7,14}$' then
    raise exception using errcode='22023',message='Phone number must be normalized to E.164';
  end if;

  insert into kala_private.listing_contacts(listing_id,phone_e164)
  values(p_listing_id,p_phone_e164)
  on conflict(listing_id) do update
    set phone_e164=excluded.phone_e164,updated_at=pg_catalog.now();
  return true;
end;
$function$;

alter function kala_private.set_listing_contact(uuid,text) owner to postgres;
revoke all on function kala_private.set_listing_contact(uuid,text) from public,anon,authenticated;
grant execute on function kala_private.set_listing_contact(uuid,text) to authenticated;

-- A caller can reveal one number only after a permanent sign-in. The function
-- never returns phone data for draft/paused/reserved/deleted/expired listings.
-- A per-user advisory lock makes the hourly quota race-safe across sessions.
create or replace function kala_private.get_listing_contact(p_listing_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_anonymous text := auth.jwt() ->> 'is_anonymous';
  v_owner_id uuid;
  v_phone text;
  v_recent_count integer;
begin
  if v_user_id is null or v_is_anonymous is distinct from 'false' then
    raise exception using errcode='28000',message='Sign in with a permanent account to view contact details';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_user_id) then
    raise exception using errcode='28000',message='A complete account profile is required';
  end if;

  select l.owner_id into v_owner_id
  from public.listings l
  where l.id=p_listing_id
    and l.status='active'
    and l.published_at is not null
    and l.deleted_at is null
    and (l.expires_at is null or l.expires_at>pg_catalog.now());
  if not found then
    return null;
  end if;
  if v_owner_id=v_user_id then
    return null;
  end if;

  select c.phone_e164 into v_phone
  from kala_private.listing_contacts c
  where c.listing_id=p_listing_id;
  if v_phone is null then
    return null;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text,0)
  );
  select count(*) into v_recent_count
  from kala_private.contact_reveal_events e
  where e.requester_id=v_user_id
    and e.requested_at>pg_catalog.now()-interval '1 hour';
  if v_recent_count>=30 then
    raise exception using errcode='P0001',message='Contact reveal rate limit exceeded';
  end if;

  insert into kala_private.contact_reveal_events(requester_id,listing_id)
  values(v_user_id,p_listing_id);
  return v_phone;
end;
$function$;

alter function kala_private.get_listing_contact(uuid) owner to postgres;
revoke all on function kala_private.get_listing_contact(uuid) from public,anon,authenticated;
grant execute on function kala_private.get_listing_contact(uuid) to authenticated;

-- PostgREST-facing wrappers are SECURITY INVOKER; authorization remains in the
-- private functions and cannot be bypassed by calling the wrapper as anon.
create or replace function public.set_listing_contact(
  p_listing_id uuid,
  p_phone_e164 text
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.set_listing_contact(p_listing_id,p_phone_e164);
$function$;

create or replace function public.get_listing_contact(p_listing_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.get_listing_contact(p_listing_id);
$function$;

revoke all on function public.set_listing_contact(uuid,text) from public,anon,authenticated;
revoke all on function public.get_listing_contact(uuid) from public,anon,authenticated;
grant execute on function public.set_listing_contact(uuid,text) to authenticated;
grant execute on function public.get_listing_contact(uuid) to authenticated;

commit;
