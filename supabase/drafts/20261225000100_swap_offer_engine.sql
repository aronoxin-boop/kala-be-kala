-- DRAFT ONLY — NOT APPLIED TO THE CONNECTED SUPABASE PROJECT.
-- Versioned two-party barter offer engine. Depends on phase1_core_schema.sql
-- and 20261222001000_atomic_listing_draft.sql.
-- No live Supabase schema or data is changed by committing this file.

begin;

create table if not exists public.swap_offers (
  id uuid primary key default gen_random_uuid(),
  target_listing_id uuid not null references public.listings(id) on delete restrict,
  proposer_id uuid not null references public.profiles(id) on delete restrict,
  recipient_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending','countered','accepted','rejected','withdrawn','expired','cancelled','disputed','completed')),
  current_version_no integer not null default 1 check (current_version_no > 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  closed_at timestamptz,
  constraint swap_offers_distinct_parties check (proposer_id <> recipient_id)
);

create table if not exists public.swap_offer_versions (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.swap_offers(id) on delete cascade,
  version_no integer not null check (version_no > 0),
  created_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending','superseded','accepted','rejected','withdrawn','expired')),
  created_at timestamptz not null default pg_catalog.now(),
  response_expires_at timestamptz not null,
  unique (offer_id, version_no),
  unique (offer_id, id)
);

create table if not exists public.swap_offer_items (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.swap_offer_versions(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete restrict,
  giver_id uuid not null references public.profiles(id) on delete restrict,
  snapshot_title text not null check (char_length(btrim(snapshot_title)) between 1 and 120),
  position smallint not null check (position between 1 and 10),
  unique (version_id, listing_id),
  unique (version_id, giver_id, position)
);

create table if not exists public.swap_offer_cash_terms (
  version_id uuid primary key references public.swap_offer_versions(id) on delete cascade,
  payer_id uuid not null references public.profiles(id) on delete restrict,
  payee_id uuid not null references public.profiles(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null default 'IRR' check (currency_code = 'IRR'),
  constraint swap_offer_cash_distinct_parties check (payer_id <> payee_id)
);

create table if not exists public.swap_offer_acceptances (
  version_id uuid not null references public.swap_offer_versions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  accepted_at timestamptz not null default pg_catalog.now(),
  primary key (version_id, user_id)
);

create table if not exists public.swap_offer_events (
  id bigint generated always as identity primary key,
  offer_id uuid not null references public.swap_offers(id) on delete cascade,
  version_id uuid references public.swap_offer_versions(id) on delete set null,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null check (event_type in
    ('created','countered','accepted_by_party','accepted','rejected','withdrawn','expired','cancelled','disputed','completed')),
  details jsonb not null default '{}'::jsonb check (pg_catalog.jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.swap_offer_completions (
  version_id uuid not null references public.swap_offer_versions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  confirmed_at timestamptz not null default pg_catalog.now(),
  primary key (version_id, user_id)
);

-- Bilateral cancellation requests after acceptance; a single party cannot unlock assets.
alter table public.swap_offer_versions
  drop constraint if exists swap_offer_versions_status_check;
alter table public.swap_offer_versions
  add constraint swap_offer_versions_status_check
  check (status in ('pending','superseded','accepted','rejected','withdrawn','expired','cancelled'));

create table if not exists public.swap_offer_cancellations (
  version_id uuid not null references public.swap_offer_versions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  requested_at timestamptz not null default pg_catalog.now(),
  primary key (version_id, user_id)
);

-- Internal active locks are not exposed through the Data API.
create table if not exists kala_private.swap_offer_listing_locks (
  listing_id uuid primary key references public.listings(id) on delete restrict,
  offer_id uuid not null references public.swap_offers(id) on delete restrict,
  version_id uuid not null references public.swap_offer_versions(id) on delete restrict,
  locked_at timestamptz not null default pg_catalog.now()
);

create index if not exists swap_offers_proposer_created_idx
  on public.swap_offers (proposer_id, created_at desc);
create index if not exists swap_offers_recipient_created_idx
  on public.swap_offers (recipient_id, created_at desc);
create index if not exists swap_offers_status_expiry_idx
  on public.swap_offers (status, expires_at);
create index if not exists swap_offer_versions_offer_idx
  on public.swap_offer_versions (offer_id, version_no desc);
create index if not exists swap_offer_items_listing_idx
  on public.swap_offer_items (listing_id);
create index if not exists swap_offer_events_offer_idx
  on public.swap_offer_events (offer_id, created_at);

alter table public.swap_offers enable row level security;
alter table public.swap_offer_versions enable row level security;
alter table public.swap_offer_items enable row level security;
alter table public.swap_offer_cash_terms enable row level security;
alter table public.swap_offer_acceptances enable row level security;
alter table public.swap_offer_events enable row level security;
alter table public.swap_offer_completions enable row level security;
alter table public.swap_offer_cancellations enable row level security;
alter table kala_private.swap_offer_listing_locks enable row level security;

-- Remove implicit/default client privileges; clients only read their own case.
revoke all on table public.swap_offers, public.swap_offer_versions,
  public.swap_offer_items, public.swap_offer_cash_terms,
  public.swap_offer_acceptances, public.swap_offer_events, public.swap_offer_completions, public.swap_offer_cancellations
  from public, anon, authenticated;
revoke all on table kala_private.swap_offer_listing_locks
  from public, anon, authenticated;

grant select (id, target_listing_id, proposer_id, recipient_id, status,
  current_version_no, expires_at, created_at, updated_at, closed_at)
  on public.swap_offers to authenticated;
grant select (id, offer_id, version_no, created_by, status, created_at, response_expires_at)
  on public.swap_offer_versions to authenticated;
grant select (id, version_id, listing_id, giver_id, snapshot_title, position)
  on public.swap_offer_items to authenticated;
grant select (version_id, payer_id, payee_id, amount_minor, currency_code)
  on public.swap_offer_cash_terms to authenticated;
grant select (version_id, user_id, accepted_at)
  on public.swap_offer_acceptances to authenticated;
grant select (id, offer_id, version_id, actor_id, event_type, details, created_at)
  on public.swap_offer_events to authenticated;
grant select (version_id, user_id, confirmed_at)
  on public.swap_offer_completions to authenticated;
grant select (version_id, user_id, requested_at)
  on public.swap_offer_cancellations to authenticated;

create or replace function kala_private.is_swap_offer_member(p_offer_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.swap_offers o
    where o.id = p_offer_id
      and (o.proposer_id = (select auth.uid()) or o.recipient_id = (select auth.uid()))
  );
$function$;

create or replace function kala_private.is_swap_version_member(p_version_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.swap_offer_versions v
    join public.swap_offers o on o.id = v.offer_id
    where v.id = p_version_id
      and (o.proposer_id = (select auth.uid()) or o.recipient_id = (select auth.uid()))
  );
$function$;

alter function kala_private.is_swap_offer_member(uuid) owner to postgres;
alter function kala_private.is_swap_version_member(uuid) owner to postgres;
revoke all on function kala_private.is_swap_offer_member(uuid) from public, anon;
revoke all on function kala_private.is_swap_version_member(uuid) from public, anon;
grant usage on schema kala_private to authenticated;
grant execute on function kala_private.is_swap_offer_member(uuid) to authenticated;
grant execute on function kala_private.is_swap_version_member(uuid) to authenticated;

create policy swap_offers_party_read on public.swap_offers
  for select to authenticated
  using (proposer_id = (select auth.uid()) or recipient_id = (select auth.uid()));
create policy swap_versions_party_read on public.swap_offer_versions
  for select to authenticated
  using (kala_private.is_swap_offer_member(offer_id));
create policy swap_items_party_read on public.swap_offer_items
  for select to authenticated
  using (kala_private.is_swap_version_member(version_id));
create policy swap_cash_party_read on public.swap_offer_cash_terms
  for select to authenticated
  using (kala_private.is_swap_version_member(version_id));
create policy swap_acceptances_party_read on public.swap_offer_acceptances
  for select to authenticated
  using (kala_private.is_swap_version_member(version_id));
create policy swap_events_party_read on public.swap_offer_events
  for select to authenticated
  using (kala_private.is_swap_offer_member(offer_id));
create policy swap_completions_party_read on public.swap_offer_completions
  for select to authenticated
  using (kala_private.is_swap_version_member(version_id));
create policy swap_cancellations_party_read on public.swap_offer_cancellations
  for select to authenticated
  using (kala_private.is_swap_version_member(version_id));

-- All writes are routed through the private transactional function.
create or replace function kala_private.submit_swap_offer(
  p_target_listing_id uuid,
  p_offer_id uuid,
  p_items jsonb,
  p_cash jsonb,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_offer_id uuid;
  v_target_id uuid;
  v_proposer uuid;
  v_recipient uuid;
  v_current_version integer;
  v_current_creator uuid;
  v_offer_expiry timestamptz;
  v_target_owner uuid;
  v_target_status text;
  v_target_published timestamptz;
  v_target_expires timestamptz;
  v_target_deleted timestamptz;
  v_version_id uuid;
  v_version_no integer;
  v_expires timestamptz;
  v_item jsonb;
  v_listing_id uuid;
  v_giver uuid;
  v_actual_owner uuid;
  v_listing_status text;
  v_listing_published timestamptz;
  v_listing_expires timestamptz;
  v_listing_deleted timestamptz;
  v_snapshot text;
  v_position integer := 0;
  v_proposer_count integer := 0;
  v_recipient_count integer := 0;
  v_amount bigint;
  v_payer_side text;
  v_payer uuid;
  v_payee uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array'
     or pg_catalog.jsonb_array_length(p_items) not between 2 and 10 then
    raise exception using errcode = '22023', message = 'Offer requires 2 to 10 listing items';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_items) x(value)
    where pg_catalog.jsonb_typeof(x.value) <> 'object'
       or not (x.value ? 'listing_id') or not (x.value ? 'giver')
  ) then
    raise exception using errcode = '22023', message = 'Malformed offer item';
  end if;
  -- Validate UUID syntax before using the IDs in ordered row locks.
  begin
    perform (x.value->>'listing_id')::uuid
    from pg_catalog.jsonb_array_elements(p_items) x(value);
  exception when invalid_text_representation then
    raise exception using errcode = '22023', message = 'Invalid listing identifier';
  end;
  if (select count(distinct (x.value->>'listing_id')::uuid)
      from pg_catalog.jsonb_array_elements(p_items) x(value))
      <> pg_catalog.jsonb_array_length(p_items) then
    raise exception using errcode = '22023', message = 'Duplicate listing in offer';
  end if;

  if p_offer_id is null then
    if p_target_listing_id is null then
      raise exception using errcode = '22023', message = 'Target listing is required';
    end if;
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at
      into v_target_owner,v_target_status,v_target_published,v_target_expires,v_target_deleted
    from public.listings l where l.id=p_target_listing_id;
    if not found or v_target_owner=v_user or v_target_status<>'active'
       or v_target_published is null or v_target_deleted is not null
       or (v_target_expires is not null and v_target_expires<=pg_catalog.now()) then
      raise exception using errcode = '22023', message = 'Target listing is unavailable';
    end if;
    v_offer_id := pg_catalog.gen_random_uuid();
    v_target_id := p_target_listing_id;
    v_proposer := v_user;
    v_recipient := v_target_owner;
    v_expires := least(
      coalesce(p_expires_at,pg_catalog.now()+interval '7 days'),
      coalesce(v_target_expires,pg_catalog.now()+interval '7 days'),
      pg_catalog.now()+interval '7 days'
    );
    if v_expires<=pg_catalog.now() then
      raise exception using errcode = '22023', message = 'Invalid offer expiry';
    end if;
    v_version_no := 1;
    insert into public.swap_offers(id,target_listing_id,proposer_id,recipient_id,status,current_version_no,expires_at)
    values (v_offer_id,v_target_id,v_proposer,v_recipient,'pending',v_version_no,v_expires);
  else
    select o.target_listing_id,o.proposer_id,o.recipient_id,o.current_version_no,o.expires_at,
           v.created_by
      into v_target_id,v_proposer,v_recipient,v_current_version,v_offer_expiry,v_current_creator
    from public.swap_offers o
    join public.swap_offer_versions v
      on v.offer_id=o.id and v.version_no=o.current_version_no
    where o.id=p_offer_id
      and (o.proposer_id=v_user or o.recipient_id=v_user)
      and o.status in ('pending','countered')
    for update of o;
    if not found or v_current_creator=v_user or v_offer_expiry<=pg_catalog.now() then
      raise exception using errcode = '22023', message = 'Offer cannot be countered';
    end if;
    v_offer_id := p_offer_id;
    v_version_no := v_current_version+1;
    v_expires := least(
      coalesce(p_expires_at,v_offer_expiry),
      v_offer_expiry,
      pg_catalog.now()+interval '7 days'
    );
    if v_expires<=pg_catalog.now() then
      raise exception using errcode = '22023', message = 'Invalid counteroffer expiry';
    end if;
    update public.swap_offer_versions
      set status='superseded'
      where offer_id=v_offer_id and version_no=v_current_version and status='pending';
    update public.swap_offers
      set current_version_no=v_version_no,status='countered',expires_at=v_expires,updated_at=pg_catalog.now()
      where id=v_offer_id;
  end if;

  -- Serialize all involved listings in a stable order to reduce deadlocks.
  for v_listing_id in
    select (x.value->>'listing_id')::uuid
    from pg_catalog.jsonb_array_elements(p_items) x(value)
    order by 1
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode = '22023', message = 'An offered listing does not exist';
    end if;
  end loop;

  if not exists (
    select 1 from pg_catalog.jsonb_array_elements(p_items) x(value)
    where (x.value->>'listing_id')::uuid=v_target_id and x.value->>'giver'='recipient'
  ) then
    raise exception using errcode = '22023', message = 'The target listing must remain on recipient side';
  end if;

  insert into public.swap_offer_versions(id,offer_id,version_no,created_by,status,response_expires_at)
  values (pg_catalog.gen_random_uuid(),v_offer_id,v_version_no,v_user,'pending',v_expires)
  returning id into v_version_id;

  for v_item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    v_position := v_position+1;
    if v_item->>'giver'='proposer' then v_giver:=v_proposer;
    elsif v_item->>'giver'='recipient' then v_giver:=v_recipient;
    else raise exception using errcode = '22023', message = 'Invalid giver side';
    end if;

    v_listing_id := (v_item->>'listing_id')::uuid;
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at,l.title
      into v_actual_owner,v_listing_status,v_listing_published,v_listing_expires,v_listing_deleted,v_snapshot
    from public.listings l where l.id=v_listing_id;
    if not found or v_actual_owner<>v_giver or v_listing_status<>'active'
       or v_listing_published is null or v_listing_deleted is not null
       or (v_listing_expires is not null and v_listing_expires<=pg_catalog.now())
       or exists(select 1 from kala_private.swap_offer_listing_locks k where k.listing_id=v_listing_id) then
      raise exception using errcode = '22023', message = 'An offered listing is not available to its giver';
    end if;
    if v_giver=v_proposer then v_proposer_count:=v_proposer_count+1;
    else v_recipient_count:=v_recipient_count+1;
    end if;
    insert into public.swap_offer_items(version_id,listing_id,giver_id,snapshot_title,position)
    values(v_version_id,v_listing_id,v_giver,v_snapshot,v_position);
  end loop;

  if v_proposer_count<1 or v_recipient_count<1 then
    raise exception using errcode = '22023', message = 'Both sides must contribute at least one listing';
  end if;

  if p_cash is not null and p_cash <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p_cash)<>'object'
       or coalesce(p_cash->>'payer_side','') not in ('proposer','recipient')
       or pg_catalog.substring(coalesce(p_cash->>'amount_minor','') from '^[1-9][0-9]{0,17}') is distinct from coalesce(p_cash->>'amount_minor','') then
      raise exception using errcode = '22023', message = 'Invalid cash terms';
    end if;
    v_amount := (p_cash->>'amount_minor')::bigint;
    if p_cash->>'payer_side'='proposer' then v_payer:=v_proposer; v_payee:=v_recipient;
    else v_payer:=v_recipient; v_payee:=v_proposer;
    end if;
    insert into public.swap_offer_cash_terms(version_id,payer_id,payee_id,amount_minor,currency_code)
    values(v_version_id,v_payer,v_payee,v_amount,'IRR');
  end if;

  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(v_offer_id,v_version_id,v_user,case when v_version_no=1 then 'created' else 'countered' end,
    pg_catalog.jsonb_build_object('version_no',v_version_no,'item_count',v_position));
  return v_offer_id;
end;
$function$;

create or replace function kala_private.accept_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_listing_id uuid;
  v_giver uuid;
  v_owner uuid;
  v_listing_status text;
  v_published timestamptz;
  v_listing_expires timestamptz;
  v_deleted timestamptz;
  v_accept_count integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_status not in ('pending','countered') or v_expires<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer is not available for acceptance';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='pending'
    and v.response_expires_at>pg_catalog.now();
  if v_version_id is null then
    raise exception using errcode='22023',message='Current offer version is not available';
  end if;

  insert into public.swap_offer_acceptances(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;

  select count(*) into v_accept_count
  from public.swap_offer_acceptances a
  where a.version_id=v_version_id and a.user_id in (v_proposer,v_recipient);
  if v_accept_count<2 then
    insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
    values(p_offer_id,v_version_id,v_user,'accepted_by_party');
    return 'awaiting_other_party';
  end if;

  -- Lock every listing in deterministic order, then revalidate ownership and status.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode='23503',message='An offer listing no longer exists';
    end if;
  end loop;

  for v_listing_id,v_giver in
    select i.listing_id,i.giver_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at
      into v_owner,v_listing_status,v_published,v_listing_expires,v_deleted
    from public.listings l where l.id=v_listing_id;
    if v_owner<>v_giver or v_listing_status<>'active' or v_published is null
       or v_deleted is not null
       or (v_listing_expires is not null and v_listing_expires<=pg_catalog.now()) then
      raise exception using errcode='23514',message='An offer listing is no longer eligible';
    end if;
    insert into kala_private.swap_offer_listing_locks(listing_id,offer_id,version_id)
    values(v_listing_id,p_offer_id,v_version_id);
    update public.listings set status='reserved',updated_at=pg_catalog.now()
      where id=v_listing_id;
  end loop;

  update public.swap_offer_versions set status='accepted' where id=v_version_id;
  update public.swap_offers set status='accepted',updated_at=pg_catalog.now() where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'accepted');
  return 'accepted';
end;
$function$;

create or replace function kala_private.reject_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at,
         v.id,v.created_by,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_user=v_creator or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be rejected by this user';
  end if;
  update public.swap_offer_versions set status='rejected' where id=v_version_id;
  update public.swap_offers set status='rejected',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'rejected');
end;
$function$;

create or replace function kala_private.withdraw_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_status text;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.status,o.expires_at,v.id,v.created_by,v.response_expires_at
    into v_status,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
    and (o.proposer_id=v_user or o.recipient_id=v_user)
  for update of o;
  if not found or v_creator<>v_user or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be withdrawn by this user';
  end if;
  update public.swap_offer_versions set status='withdrawn' where id=v_version_id;
  update public.swap_offers set status='withdrawn',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'withdrawn');
end;
$function$;

create or replace function kala_private.expire_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_status text;
  v_version_id uuid;
  v_offer_expiry timestamptz;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.expires_at,
         v.id,v.status,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_offer_expiry,
         v_version_id,v_version_status,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) then
    raise exception using errcode='22023',message='Offer is not available to this user';
  end if;
  if v_status='expired' or v_version_status='expired' then
    return 'expired';
  end if;
  if v_status not in ('pending','countered') or v_version_status<>'pending' then
    return 'not_open';
  end if;
  if v_offer_expiry>pg_catalog.now() and v_version_expiry>pg_catalog.now() then
    return 'not_expired';
  end if;
  update public.swap_offer_versions set status='expired' where id=v_version_id;
  update public.swap_offers set status='expired',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'expired');
  return 'expired';
end;
$function$;

create or replace function kala_private.cancel_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_listing_id uuid;
  v_lock_count integer;
  v_inserted integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,v.id
    into v_proposer,v_recipient,v_status,v_version_no,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='accepted'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only a mutually accepted offer can be cancelled';
  end if;

  insert into public.swap_offer_cancellations(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  get diagnostics v_inserted = row_count;
  select count(*) into v_count from public.swap_offer_cancellations c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    if v_inserted=1 then
      insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
      values(p_offer_id,v_version_id,v_user,'cancelled',
        pg_catalog.jsonb_build_object('cancellation_state','awaiting_other_party'));
    end if;
    return 'awaiting_other_party';
  end if;

  select count(*) into v_lock_count from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings
      set status=case
        when deleted_at is not null or (expires_at is not null and expires_at<=pg_catalog.now())
          then 'archived'
        else 'active'
      end,
      updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be safely released';
    end if;
  end loop;

  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offer_versions set status='cancelled' where id=v_version_id;
  update public.swap_offers set status='cancelled',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(p_offer_id,v_version_id,v_user,'cancelled',
    pg_catalog.jsonb_build_object('cancellation_state','confirmed_by_both'));
  return 'cancelled';
end;
$function$;

create or replace function kala_private.complete_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_lock_count integer;
  v_listing_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no
    into v_proposer,v_recipient,v_status,v_version_no
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Offer is not awaiting completion';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='accepted';
  if v_version_id is null then
    raise exception using errcode='22023',message='Accepted version not found';
  end if;
  insert into public.swap_offer_completions(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  select count(*) into v_count from public.swap_offer_completions c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    return 'awaiting_other_party';
  end if;

  -- Fail closed if any asset lock is missing or belongs to another offer/version.
  select count(*) into v_lock_count
  from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id)
     or exists (
       select 1
       from public.swap_offer_items i
       left join kala_private.swap_offer_listing_locks k
         on k.listing_id=i.listing_id
        and k.offer_id=p_offer_id
        and k.version_id=v_version_id
       where i.version_id=v_version_id and k.listing_id is null
     ) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  -- Both parties confirmed. Complete all assets and release the active locks atomically.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings set status='completed',updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be completed';
    end if;
  end loop;
  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offers set status='completed',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'completed');
  return 'completed';
end;
$function$;

create or replace function kala_private.dispute_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,v.id
    into v_proposer,v_recipient,v_status,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only an accepted offer can be disputed';
  end if;
  update public.swap_offers set status='disputed',updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'disputed');
  -- Locks deliberately remain until an audited administrative resolution.
end;
$function$;

alter function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) owner to postgres;
alter function kala_private.accept_swap_offer(uuid) owner to postgres;
alter function kala_private.reject_swap_offer(uuid) owner to postgres;
alter function kala_private.withdraw_swap_offer(uuid) owner to postgres;
alter function kala_private.expire_swap_offer(uuid) owner to postgres;
alter function kala_private.cancel_swap_offer(uuid) owner to postgres;
alter function kala_private.complete_swap_offer(uuid) owner to postgres;
alter function kala_private.dispute_swap_offer(uuid) owner to postgres;
revoke all on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function kala_private.accept_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function kala_private.accept_swap_offer(uuid) to authenticated;
grant execute on function kala_private.reject_swap_offer(uuid) to authenticated;
grant execute on function kala_private.withdraw_swap_offer(uuid) to authenticated;
grant execute on function kala_private.expire_swap_offer(uuid) to authenticated;
grant execute on function kala_private.cancel_swap_offer(uuid) to authenticated;
grant execute on function kala_private.complete_swap_offer(uuid) to authenticated;
grant execute on function kala_private.dispute_swap_offer(uuid) to authenticated;

create or replace function public.submit_swap_offer(
  p_target_listing_id uuid,
  p_offer_id uuid,
  p_items jsonb,
  p_cash jsonb default null,
  p_expires_at timestamptz default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.submit_swap_offer(p_target_listing_id,p_offer_id,p_items,p_cash,p_expires_at);
$function$;

create or replace function public.accept_swap_offer(p_offer_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.accept_swap_offer(p_offer_id);
$function$;

revoke all on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.accept_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function public.accept_swap_offer(uuid) to authenticated;

create or replace function public.reject_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.reject_swap_offer(p_offer_id); $function$;

create or replace function public.withdraw_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.withdraw_swap_offer(p_offer_id); $function$;

create or replace function public.expire_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.expire_swap_offer(p_offer_id); $function$;

create or replace function public.cancel_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.cancel_swap_offer(p_offer_id); $function$;

create or replace function public.complete_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.complete_swap_offer(p_offer_id); $function$;

create or replace function public.dispute_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.dispute_swap_offer(p_offer_id); $function$;

revoke all on function public.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.reject_swap_offer(uuid) to authenticated;
grant execute on function public.withdraw_swap_offer(uuid) to authenticated;
grant execute on function public.expire_swap_offer(uuid) to authenticated;
grant execute on function public.cancel_swap_offer(uuid) to authenticated;
grant execute on function public.complete_swap_offer(uuid) to authenticated;
grant execute on function public.dispute_swap_offer(uuid) to authenticated;

commit;
 then
      raise exception using errcode = '22023', message = 'Invalid cash terms';
    end if;
    v_amount := (p_cash->>'amount_minor')::bigint;
    if p_cash->>'payer_side'='proposer' then v_payer:=v_proposer; v_payee:=v_recipient;
    else v_payer:=v_recipient; v_payee:=v_proposer;
    end if;
    insert into public.swap_offer_cash_terms(version_id,payer_id,payee_id,amount_minor,currency_code)
    values(v_version_id,v_payer,v_payee,v_amount,'IRR');
  end if;

  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(v_offer_id,v_version_id,v_user,case when v_version_no=1 then 'created' else 'countered' end,
    pg_catalog.jsonb_build_object('version_no',v_version_no,'item_count',v_position));
  return v_offer_id;
end;
$function$;

create or replace function kala_private.accept_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_listing_id uuid;
  v_giver uuid;
  v_owner uuid;
  v_listing_status text;
  v_published timestamptz;
  v_listing_expires timestamptz;
  v_deleted timestamptz;
  v_accept_count integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_status not in ('pending','countered') or v_expires<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer is not available for acceptance';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='pending'
    and v.response_expires_at>pg_catalog.now();
  if v_version_id is null then
    raise exception using errcode='22023',message='Current offer version is not available';
  end if;

  insert into public.swap_offer_acceptances(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;

  select count(*) into v_accept_count
  from public.swap_offer_acceptances a
  where a.version_id=v_version_id and a.user_id in (v_proposer,v_recipient);
  if v_accept_count<2 then
    insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
    values(p_offer_id,v_version_id,v_user,'accepted_by_party');
    return 'awaiting_other_party';
  end if;

  -- Lock every listing in deterministic order, then revalidate ownership and status.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode='23503',message='An offer listing no longer exists';
    end if;
  end loop;

  for v_listing_id,v_giver in
    select i.listing_id,i.giver_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at
      into v_owner,v_listing_status,v_published,v_listing_expires,v_deleted
    from public.listings l where l.id=v_listing_id;
    if v_owner<>v_giver or v_listing_status<>'active' or v_published is null
       or v_deleted is not null
       or (v_listing_expires is not null and v_listing_expires<=pg_catalog.now()) then
      raise exception using errcode='23514',message='An offer listing is no longer eligible';
    end if;
    insert into kala_private.swap_offer_listing_locks(listing_id,offer_id,version_id)
    values(v_listing_id,p_offer_id,v_version_id);
    update public.listings set status='reserved',updated_at=pg_catalog.now()
      where id=v_listing_id;
  end loop;

  update public.swap_offer_versions set status='accepted' where id=v_version_id;
  update public.swap_offers set status='accepted',updated_at=pg_catalog.now() where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'accepted');
  return 'accepted';
end;
$function$;

create or replace function kala_private.reject_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at,
         v.id,v.created_by,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_user=v_creator or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be rejected by this user';
  end if;
  update public.swap_offer_versions set status='rejected' where id=v_version_id;
  update public.swap_offers set status='rejected',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'rejected');
end;
$function$;

create or replace function kala_private.withdraw_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_status text;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.status,o.expires_at,v.id,v.created_by,v.response_expires_at
    into v_status,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
    and (o.proposer_id=v_user or o.recipient_id=v_user)
  for update of o;
  if not found or v_creator<>v_user or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be withdrawn by this user';
  end if;
  update public.swap_offer_versions set status='withdrawn' where id=v_version_id;
  update public.swap_offers set status='withdrawn',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'withdrawn');
end;
$function$;

create or replace function kala_private.expire_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_status text;
  v_version_id uuid;
  v_offer_expiry timestamptz;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.expires_at,
         v.id,v.status,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_offer_expiry,
         v_version_id,v_version_status,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) then
    raise exception using errcode='22023',message='Offer is not available to this user';
  end if;
  if v_status='expired' or v_version_status='expired' then
    return 'expired';
  end if;
  if v_status not in ('pending','countered') or v_version_status<>'pending' then
    return 'not_open';
  end if;
  if v_offer_expiry>pg_catalog.now() and v_version_expiry>pg_catalog.now() then
    return 'not_expired';
  end if;
  update public.swap_offer_versions set status='expired' where id=v_version_id;
  update public.swap_offers set status='expired',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'expired');
  return 'expired';
end;
$function$;

create or replace function kala_private.cancel_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_listing_id uuid;
  v_lock_count integer;
  v_inserted integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,v.id
    into v_proposer,v_recipient,v_status,v_version_no,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='accepted'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only a mutually accepted offer can be cancelled';
  end if;

  insert into public.swap_offer_cancellations(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  get diagnostics v_inserted = row_count;
  select count(*) into v_count from public.swap_offer_cancellations c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    if v_inserted=1 then
      insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
      values(p_offer_id,v_version_id,v_user,'cancelled',
        pg_catalog.jsonb_build_object('cancellation_state','awaiting_other_party'));
    end if;
    return 'awaiting_other_party';
  end if;

  select count(*) into v_lock_count from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings
      set status=case
        when deleted_at is not null or (expires_at is not null and expires_at<=pg_catalog.now())
          then 'archived'
        else 'active'
      end,
      updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be safely released';
    end if;
  end loop;

  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offer_versions set status='cancelled' where id=v_version_id;
  update public.swap_offers set status='cancelled',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(p_offer_id,v_version_id,v_user,'cancelled',
    pg_catalog.jsonb_build_object('cancellation_state','confirmed_by_both'));
  return 'cancelled';
end;
$function$;

create or replace function kala_private.complete_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_lock_count integer;
  v_listing_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no
    into v_proposer,v_recipient,v_status,v_version_no
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Offer is not awaiting completion';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='accepted';
  if v_version_id is null then
    raise exception using errcode='22023',message='Accepted version not found';
  end if;
  insert into public.swap_offer_completions(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  select count(*) into v_count from public.swap_offer_completions c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    return 'awaiting_other_party';
  end if;

  -- Fail closed if any asset lock is missing or belongs to another offer/version.
  select count(*) into v_lock_count
  from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id)
     or exists (
       select 1
       from public.swap_offer_items i
       left join kala_private.swap_offer_listing_locks k
         on k.listing_id=i.listing_id
        and k.offer_id=p_offer_id
        and k.version_id=v_version_id
       where i.version_id=v_version_id and k.listing_id is null
     ) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  -- Both parties confirmed. Complete all assets and release the active locks atomically.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings set status='completed',updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be completed';
    end if;
  end loop;
  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offers set status='completed',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'completed');
  return 'completed';
end;
$function$;

create or replace function kala_private.dispute_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,v.id
    into v_proposer,v_recipient,v_status,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only an accepted offer can be disputed';
  end if;
  update public.swap_offers set status='disputed',updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'disputed');
  -- Locks deliberately remain until an audited administrative resolution.
end;
$function$;

alter function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) owner to postgres;
alter function kala_private.accept_swap_offer(uuid) owner to postgres;
alter function kala_private.reject_swap_offer(uuid) owner to postgres;
alter function kala_private.withdraw_swap_offer(uuid) owner to postgres;
alter function kala_private.expire_swap_offer(uuid) owner to postgres;
alter function kala_private.cancel_swap_offer(uuid) owner to postgres;
alter function kala_private.complete_swap_offer(uuid) owner to postgres;
alter function kala_private.dispute_swap_offer(uuid) owner to postgres;
revoke all on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function kala_private.accept_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function kala_private.accept_swap_offer(uuid) to authenticated;
grant execute on function kala_private.reject_swap_offer(uuid) to authenticated;
grant execute on function kala_private.withdraw_swap_offer(uuid) to authenticated;
grant execute on function kala_private.expire_swap_offer(uuid) to authenticated;
grant execute on function kala_private.cancel_swap_offer(uuid) to authenticated;
grant execute on function kala_private.complete_swap_offer(uuid) to authenticated;
grant execute on function kala_private.dispute_swap_offer(uuid) to authenticated;

create or replace function public.submit_swap_offer(
  p_target_listing_id uuid,
  p_offer_id uuid,
  p_items jsonb,
  p_cash jsonb default null,
  p_expires_at timestamptz default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.submit_swap_offer(p_target_listing_id,p_offer_id,p_items,p_cash,p_expires_at);
$function$;

create or replace function public.accept_swap_offer(p_offer_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.accept_swap_offer(p_offer_id);
$function$;

revoke all on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.accept_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function public.accept_swap_offer(uuid) to authenticated;

create or replace function public.reject_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.reject_swap_offer(p_offer_id); $function$;

create or replace function public.withdraw_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.withdraw_swap_offer(p_offer_id); $function$;

create or replace function public.expire_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.expire_swap_offer(p_offer_id); $function$;

create or replace function public.cancel_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.cancel_swap_offer(p_offer_id); $function$;

create or replace function public.complete_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.complete_swap_offer(p_offer_id); $function$;

create or replace function public.dispute_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.dispute_swap_offer(p_offer_id); $function$;

revoke all on function public.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.reject_swap_offer(uuid) to authenticated;
grant execute on function public.withdraw_swap_offer(uuid) to authenticated;
grant execute on function public.expire_swap_offer(uuid) to authenticated;
grant execute on function public.cancel_swap_offer(uuid) to authenticated;
grant execute on function public.complete_swap_offer(uuid) to authenticated;
grant execute on function public.dispute_swap_offer(uuid) to authenticated;

commit;
 then
      raise exception using errcode = '22023', message = 'Invalid cash terms';
    end if;
    v_amount := (p_cash->>'amount_minor')::bigint;
    if p_cash->>'payer_side'='proposer' then v_payer:=v_proposer; v_payee:=v_recipient;
    else v_payer:=v_recipient; v_payee:=v_proposer;
    end if;
    insert into public.swap_offer_cash_terms(version_id,payer_id,payee_id,amount_minor,currency_code)
    values(v_version_id,v_payer,v_payee,v_amount,'IRR');
  end if;

  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(v_offer_id,v_version_id,v_user,case when v_version_no=1 then 'created' else 'countered' end,
    pg_catalog.jsonb_build_object('version_no',v_version_no,'item_count',v_position));
  return v_offer_id;
end;
$function$;

create or replace function kala_private.accept_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_listing_id uuid;
  v_giver uuid;
  v_owner uuid;
  v_listing_status text;
  v_published timestamptz;
  v_listing_expires timestamptz;
  v_deleted timestamptz;
  v_accept_count integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_status not in ('pending','countered') or v_expires<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer is not available for acceptance';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='pending'
    and v.response_expires_at>pg_catalog.now();
  if v_version_id is null then
    raise exception using errcode='22023',message='Current offer version is not available';
  end if;

  insert into public.swap_offer_acceptances(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;

  select count(*) into v_accept_count
  from public.swap_offer_acceptances a
  where a.version_id=v_version_id and a.user_id in (v_proposer,v_recipient);
  if v_accept_count<2 then
    insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
    values(p_offer_id,v_version_id,v_user,'accepted_by_party');
    return 'awaiting_other_party';
  end if;

  -- Lock every listing in deterministic order, then revalidate ownership and status.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode='23503',message='An offer listing no longer exists';
    end if;
  end loop;

  for v_listing_id,v_giver in
    select i.listing_id,i.giver_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at
      into v_owner,v_listing_status,v_published,v_listing_expires,v_deleted
    from public.listings l where l.id=v_listing_id;
    if v_owner<>v_giver or v_listing_status<>'active' or v_published is null
       or v_deleted is not null
       or (v_listing_expires is not null and v_listing_expires<=pg_catalog.now()) then
      raise exception using errcode='23514',message='An offer listing is no longer eligible';
    end if;
    insert into kala_private.swap_offer_listing_locks(listing_id,offer_id,version_id)
    values(v_listing_id,p_offer_id,v_version_id);
    update public.listings set status='reserved',updated_at=pg_catalog.now()
      where id=v_listing_id;
  end loop;

  update public.swap_offer_versions set status='accepted' where id=v_version_id;
  update public.swap_offers set status='accepted',updated_at=pg_catalog.now() where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'accepted');
  return 'accepted';
end;
$function$;

create or replace function kala_private.reject_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at,
         v.id,v.created_by,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_user=v_creator or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be rejected by this user';
  end if;
  update public.swap_offer_versions set status='rejected' where id=v_version_id;
  update public.swap_offers set status='rejected',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'rejected');
end;
$function$;

create or replace function kala_private.withdraw_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_status text;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.status,o.expires_at,v.id,v.created_by,v.response_expires_at
    into v_status,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
    and (o.proposer_id=v_user or o.recipient_id=v_user)
  for update of o;
  if not found or v_creator<>v_user or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be withdrawn by this user';
  end if;
  update public.swap_offer_versions set status='withdrawn' where id=v_version_id;
  update public.swap_offers set status='withdrawn',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'withdrawn');
end;
$function$;

create or replace function kala_private.expire_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_status text;
  v_version_id uuid;
  v_offer_expiry timestamptz;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.expires_at,
         v.id,v.status,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_offer_expiry,
         v_version_id,v_version_status,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) then
    raise exception using errcode='22023',message='Offer is not available to this user';
  end if;
  if v_status='expired' or v_version_status='expired' then
    return 'expired';
  end if;
  if v_status not in ('pending','countered') or v_version_status<>'pending' then
    return 'not_open';
  end if;
  if v_offer_expiry>pg_catalog.now() and v_version_expiry>pg_catalog.now() then
    return 'not_expired';
  end if;
  update public.swap_offer_versions set status='expired' where id=v_version_id;
  update public.swap_offers set status='expired',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'expired');
  return 'expired';
end;
$function$;

create or replace function kala_private.cancel_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_listing_id uuid;
  v_lock_count integer;
  v_inserted integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,v.id
    into v_proposer,v_recipient,v_status,v_version_no,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='accepted'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only a mutually accepted offer can be cancelled';
  end if;

  insert into public.swap_offer_cancellations(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  get diagnostics v_inserted = row_count;
  select count(*) into v_count from public.swap_offer_cancellations c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    if v_inserted=1 then
      insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
      values(p_offer_id,v_version_id,v_user,'cancelled',
        pg_catalog.jsonb_build_object('cancellation_state','awaiting_other_party'));
    end if;
    return 'awaiting_other_party';
  end if;

  select count(*) into v_lock_count from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings
      set status=case
        when deleted_at is not null or (expires_at is not null and expires_at<=pg_catalog.now())
          then 'archived'
        else 'active'
      end,
      updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be safely released';
    end if;
  end loop;

  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offer_versions set status='cancelled' where id=v_version_id;
  update public.swap_offers set status='cancelled',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(p_offer_id,v_version_id,v_user,'cancelled',
    pg_catalog.jsonb_build_object('cancellation_state','confirmed_by_both'));
  return 'cancelled';
end;
$function$;

create or replace function kala_private.complete_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_lock_count integer;
  v_listing_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no
    into v_proposer,v_recipient,v_status,v_version_no
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Offer is not awaiting completion';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='accepted';
  if v_version_id is null then
    raise exception using errcode='22023',message='Accepted version not found';
  end if;
  insert into public.swap_offer_completions(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  select count(*) into v_count from public.swap_offer_completions c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    return 'awaiting_other_party';
  end if;

  -- Fail closed if any asset lock is missing or belongs to another offer/version.
  select count(*) into v_lock_count
  from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id)
     or exists (
       select 1
       from public.swap_offer_items i
       left join kala_private.swap_offer_listing_locks k
         on k.listing_id=i.listing_id
        and k.offer_id=p_offer_id
        and k.version_id=v_version_id
       where i.version_id=v_version_id and k.listing_id is null
     ) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  -- Both parties confirmed. Complete all assets and release the active locks atomically.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings set status='completed',updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be completed';
    end if;
  end loop;
  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offers set status='completed',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'completed');
  return 'completed';
end;
$function$;

create or replace function kala_private.dispute_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,v.id
    into v_proposer,v_recipient,v_status,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only an accepted offer can be disputed';
  end if;
  update public.swap_offers set status='disputed',updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'disputed');
  -- Locks deliberately remain until an audited administrative resolution.
end;
$function$;

alter function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) owner to postgres;
alter function kala_private.accept_swap_offer(uuid) owner to postgres;
alter function kala_private.reject_swap_offer(uuid) owner to postgres;
alter function kala_private.withdraw_swap_offer(uuid) owner to postgres;
alter function kala_private.expire_swap_offer(uuid) owner to postgres;
alter function kala_private.cancel_swap_offer(uuid) owner to postgres;
alter function kala_private.complete_swap_offer(uuid) owner to postgres;
alter function kala_private.dispute_swap_offer(uuid) owner to postgres;
revoke all on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function kala_private.accept_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function kala_private.accept_swap_offer(uuid) to authenticated;
grant execute on function kala_private.reject_swap_offer(uuid) to authenticated;
grant execute on function kala_private.withdraw_swap_offer(uuid) to authenticated;
grant execute on function kala_private.expire_swap_offer(uuid) to authenticated;
grant execute on function kala_private.cancel_swap_offer(uuid) to authenticated;
grant execute on function kala_private.complete_swap_offer(uuid) to authenticated;
grant execute on function kala_private.dispute_swap_offer(uuid) to authenticated;

create or replace function public.submit_swap_offer(
  p_target_listing_id uuid,
  p_offer_id uuid,
  p_items jsonb,
  p_cash jsonb default null,
  p_expires_at timestamptz default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.submit_swap_offer(p_target_listing_id,p_offer_id,p_items,p_cash,p_expires_at);
$function$;

create or replace function public.accept_swap_offer(p_offer_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.accept_swap_offer(p_offer_id);
$function$;

revoke all on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.accept_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function public.accept_swap_offer(uuid) to authenticated;

create or replace function public.reject_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.reject_swap_offer(p_offer_id); $function$;

create or replace function public.withdraw_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.withdraw_swap_offer(p_offer_id); $function$;

create or replace function public.expire_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.expire_swap_offer(p_offer_id); $function$;

create or replace function public.cancel_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.cancel_swap_offer(p_offer_id); $function$;

create or replace function public.complete_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.complete_swap_offer(p_offer_id); $function$;

create or replace function public.dispute_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.dispute_swap_offer(p_offer_id); $function$;

revoke all on function public.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.reject_swap_offer(uuid) to authenticated;
grant execute on function public.withdraw_swap_offer(uuid) to authenticated;
grant execute on function public.expire_swap_offer(uuid) to authenticated;
grant execute on function public.cancel_swap_offer(uuid) to authenticated;
grant execute on function public.complete_swap_offer(uuid) to authenticated;
grant execute on function public.dispute_swap_offer(uuid) to authenticated;

commit;
 then
      raise exception using errcode = '22023', message = 'Invalid cash terms';
    end if;
    v_amount := (p_cash->>'amount_minor')::bigint;
    if p_cash->>'payer_side'='proposer' then v_payer:=v_proposer; v_payee:=v_recipient;
    else v_payer:=v_recipient; v_payee:=v_proposer;
    end if;
    insert into public.swap_offer_cash_terms(version_id,payer_id,payee_id,amount_minor,currency_code)
    values(v_version_id,v_payer,v_payee,v_amount,'IRR');
  end if;

  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(v_offer_id,v_version_id,v_user,case when v_version_no=1 then 'created' else 'countered' end,
    pg_catalog.jsonb_build_object('version_no',v_version_no,'item_count',v_position));
  return v_offer_id;
end;
$function$;

create or replace function kala_private.accept_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_listing_id uuid;
  v_giver uuid;
  v_owner uuid;
  v_listing_status text;
  v_published timestamptz;
  v_listing_expires timestamptz;
  v_deleted timestamptz;
  v_accept_count integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_status not in ('pending','countered') or v_expires<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer is not available for acceptance';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='pending'
    and v.response_expires_at>pg_catalog.now();
  if v_version_id is null then
    raise exception using errcode='22023',message='Current offer version is not available';
  end if;

  insert into public.swap_offer_acceptances(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;

  select count(*) into v_accept_count
  from public.swap_offer_acceptances a
  where a.version_id=v_version_id and a.user_id in (v_proposer,v_recipient);
  if v_accept_count<2 then
    insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
    values(p_offer_id,v_version_id,v_user,'accepted_by_party');
    return 'awaiting_other_party';
  end if;

  -- Lock every listing in deterministic order, then revalidate ownership and status.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode='23503',message='An offer listing no longer exists';
    end if;
  end loop;

  for v_listing_id,v_giver in
    select i.listing_id,i.giver_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at
      into v_owner,v_listing_status,v_published,v_listing_expires,v_deleted
    from public.listings l where l.id=v_listing_id;
    if v_owner<>v_giver or v_listing_status<>'active' or v_published is null
       or v_deleted is not null
       or (v_listing_expires is not null and v_listing_expires<=pg_catalog.now()) then
      raise exception using errcode='23514',message='An offer listing is no longer eligible';
    end if;
    insert into kala_private.swap_offer_listing_locks(listing_id,offer_id,version_id)
    values(v_listing_id,p_offer_id,v_version_id);
    update public.listings set status='reserved',updated_at=pg_catalog.now()
      where id=v_listing_id;
  end loop;

  update public.swap_offer_versions set status='accepted' where id=v_version_id;
  update public.swap_offers set status='accepted',updated_at=pg_catalog.now() where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'accepted');
  return 'accepted';
end;
$function$;

create or replace function kala_private.reject_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,o.expires_at,
         v.id,v.created_by,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_version_no,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient)
     or v_user=v_creator or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be rejected by this user';
  end if;
  update public.swap_offer_versions set status='rejected' where id=v_version_id;
  update public.swap_offers set status='rejected',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'rejected');
end;
$function$;

create or replace function kala_private.withdraw_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_status text;
  v_expires timestamptz;
  v_version_id uuid;
  v_creator uuid;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.status,o.expires_at,v.id,v.created_by,v.response_expires_at
    into v_status,v_expires,v_version_id,v_creator,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='pending'
  where o.id=p_offer_id
    and (o.proposer_id=v_user or o.recipient_id=v_user)
  for update of o;
  if not found or v_creator<>v_user or v_status not in ('pending','countered')
     or v_expires<=pg_catalog.now() or v_version_expiry<=pg_catalog.now() then
    raise exception using errcode='22023',message='Offer cannot be withdrawn by this user';
  end if;
  update public.swap_offer_versions set status='withdrawn' where id=v_version_id;
  update public.swap_offers set status='withdrawn',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
    where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'withdrawn');
end;
$function$;

create or replace function kala_private.expire_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_status text;
  v_version_id uuid;
  v_offer_expiry timestamptz;
  v_version_expiry timestamptz;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.expires_at,
         v.id,v.status,v.response_expires_at
    into v_proposer,v_recipient,v_status,v_offer_expiry,
         v_version_id,v_version_status,v_version_expiry
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) then
    raise exception using errcode='22023',message='Offer is not available to this user';
  end if;
  if v_status='expired' or v_version_status='expired' then
    return 'expired';
  end if;
  if v_status not in ('pending','countered') or v_version_status<>'pending' then
    return 'not_open';
  end if;
  if v_offer_expiry>pg_catalog.now() and v_version_expiry>pg_catalog.now() then
    return 'not_expired';
  end if;
  update public.swap_offer_versions set status='expired' where id=v_version_id;
  update public.swap_offers set status='expired',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'expired');
  return 'expired';
end;
$function$;

create or replace function kala_private.cancel_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_listing_id uuid;
  v_lock_count integer;
  v_inserted integer;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no,v.id
    into v_proposer,v_recipient,v_status,v_version_no,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v
    on v.offer_id=o.id and v.version_no=o.current_version_no and v.status='accepted'
  where o.id=p_offer_id
  for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only a mutually accepted offer can be cancelled';
  end if;

  insert into public.swap_offer_cancellations(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  get diagnostics v_inserted = row_count;
  select count(*) into v_count from public.swap_offer_cancellations c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    if v_inserted=1 then
      insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
      values(p_offer_id,v_version_id,v_user,'cancelled',
        pg_catalog.jsonb_build_object('cancellation_state','awaiting_other_party'));
    end if;
    return 'awaiting_other_party';
  end if;

  select count(*) into v_lock_count from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings
      set status=case
        when deleted_at is not null or (expires_at is not null and expires_at<=pg_catalog.now())
          then 'archived'
        else 'active'
      end,
      updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be safely released';
    end if;
  end loop;

  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offer_versions set status='cancelled' where id=v_version_id;
  update public.swap_offers set status='cancelled',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type,details)
  values(p_offer_id,v_version_id,v_user,'cancelled',
    pg_catalog.jsonb_build_object('cancellation_state','confirmed_by_both'));
  return 'cancelled';
end;
$function$;

create or replace function kala_private.complete_swap_offer(p_offer_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_no integer;
  v_version_id uuid;
  v_count integer;
  v_lock_count integer;
  v_listing_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,o.current_version_no
    into v_proposer,v_recipient,v_status,v_version_no
  from public.swap_offers o where o.id=p_offer_id for update;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Offer is not awaiting completion';
  end if;
  select v.id into v_version_id from public.swap_offer_versions v
  where v.offer_id=p_offer_id and v.version_no=v_version_no and v.status='accepted';
  if v_version_id is null then
    raise exception using errcode='22023',message='Accepted version not found';
  end if;
  insert into public.swap_offer_completions(version_id,user_id)
  values(v_version_id,v_user) on conflict(version_id,user_id) do nothing;
  select count(*) into v_count from public.swap_offer_completions c
  where c.version_id=v_version_id and c.user_id in (v_proposer,v_recipient);
  if v_count<2 then
    return 'awaiting_other_party';
  end if;

  -- Fail closed if any asset lock is missing or belongs to another offer/version.
  select count(*) into v_lock_count
  from kala_private.swap_offer_listing_locks k
  where k.offer_id=p_offer_id and k.version_id=v_version_id;
  if v_lock_count<>(select count(*) from public.swap_offer_items i where i.version_id=v_version_id)
     or exists (
       select 1
       from public.swap_offer_items i
       left join kala_private.swap_offer_listing_locks k
         on k.listing_id=i.listing_id
        and k.offer_id=p_offer_id
        and k.version_id=v_version_id
       where i.version_id=v_version_id and k.listing_id is null
     ) then
    raise exception using errcode='23514',message='Accepted offer is missing one or more active listing locks';
  end if;

  -- Both parties confirmed. Complete all assets and release the active locks atomically.
  for v_listing_id in
    select i.listing_id from public.swap_offer_items i
    where i.version_id=v_version_id order by i.listing_id
  loop
    update public.listings set status='completed',updated_at=pg_catalog.now()
    where id=v_listing_id and status='reserved';
    if not found then
      raise exception using errcode='23514',message='A reserved listing could not be completed';
    end if;
  end loop;
  delete from kala_private.swap_offer_listing_locks
  where offer_id=p_offer_id and version_id=v_version_id;
  update public.swap_offers set status='completed',closed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'completed');
  return 'completed';
end;
$function$;

create or replace function kala_private.dispute_swap_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_proposer uuid;
  v_recipient uuid;
  v_status text;
  v_version_id uuid;
begin
  if v_user is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='Authentication required';
  end if;
  select o.proposer_id,o.recipient_id,o.status,v.id
    into v_proposer,v_recipient,v_status,v_version_id
  from public.swap_offers o
  join public.swap_offer_versions v on v.offer_id=o.id and v.version_no=o.current_version_no
  where o.id=p_offer_id for update of o;
  if not found or v_user not in (v_proposer,v_recipient) or v_status<>'accepted' then
    raise exception using errcode='22023',message='Only an accepted offer can be disputed';
  end if;
  update public.swap_offers set status='disputed',updated_at=pg_catalog.now()
  where id=p_offer_id;
  insert into public.swap_offer_events(offer_id,version_id,actor_id,event_type)
  values(p_offer_id,v_version_id,v_user,'disputed');
  -- Locks deliberately remain until an audited administrative resolution.
end;
$function$;

alter function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) owner to postgres;
alter function kala_private.accept_swap_offer(uuid) owner to postgres;
alter function kala_private.reject_swap_offer(uuid) owner to postgres;
alter function kala_private.withdraw_swap_offer(uuid) owner to postgres;
alter function kala_private.expire_swap_offer(uuid) owner to postgres;
alter function kala_private.cancel_swap_offer(uuid) owner to postgres;
alter function kala_private.complete_swap_offer(uuid) owner to postgres;
alter function kala_private.dispute_swap_offer(uuid) owner to postgres;
revoke all on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function kala_private.accept_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function kala_private.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function kala_private.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function kala_private.accept_swap_offer(uuid) to authenticated;
grant execute on function kala_private.reject_swap_offer(uuid) to authenticated;
grant execute on function kala_private.withdraw_swap_offer(uuid) to authenticated;
grant execute on function kala_private.expire_swap_offer(uuid) to authenticated;
grant execute on function kala_private.cancel_swap_offer(uuid) to authenticated;
grant execute on function kala_private.complete_swap_offer(uuid) to authenticated;
grant execute on function kala_private.dispute_swap_offer(uuid) to authenticated;

create or replace function public.submit_swap_offer(
  p_target_listing_id uuid,
  p_offer_id uuid,
  p_items jsonb,
  p_cash jsonb default null,
  p_expires_at timestamptz default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.submit_swap_offer(p_target_listing_id,p_offer_id,p_items,p_cash,p_expires_at);
$function$;

create or replace function public.accept_swap_offer(p_offer_id uuid)
returns text
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.accept_swap_offer(p_offer_id);
$function$;

revoke all on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) from public,anon,authenticated;
revoke all on function public.accept_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.submit_swap_offer(uuid,uuid,jsonb,jsonb,timestamptz) to authenticated;
grant execute on function public.accept_swap_offer(uuid) to authenticated;

create or replace function public.reject_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.reject_swap_offer(p_offer_id); $function$;

create or replace function public.withdraw_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.withdraw_swap_offer(p_offer_id); $function$;

create or replace function public.expire_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.expire_swap_offer(p_offer_id); $function$;

create or replace function public.cancel_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.cancel_swap_offer(p_offer_id); $function$;

create or replace function public.complete_swap_offer(p_offer_id uuid)
returns text
language sql security invoker set search_path = ''
as $function$ select kala_private.complete_swap_offer(p_offer_id); $function$;

create or replace function public.dispute_swap_offer(p_offer_id uuid)
returns void
language sql security invoker set search_path = ''
as $function$ select kala_private.dispute_swap_offer(p_offer_id); $function$;

revoke all on function public.reject_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.withdraw_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.expire_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.cancel_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.complete_swap_offer(uuid) from public,anon,authenticated;
revoke all on function public.dispute_swap_offer(uuid) from public,anon,authenticated;
grant execute on function public.reject_swap_offer(uuid) to authenticated;
grant execute on function public.withdraw_swap_offer(uuid) to authenticated;
grant execute on function public.expire_swap_offer(uuid) to authenticated;
grant execute on function public.cancel_swap_offer(uuid) to authenticated;
grant execute on function public.complete_swap_offer(uuid) to authenticated;
grant execute on function public.dispute_swap_offer(uuid) to authenticated;

commit;
