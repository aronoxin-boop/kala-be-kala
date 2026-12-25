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
alter table kala_private.swap_offer_listing_locks enable row level security;

-- Remove implicit/default client privileges; clients only read their own case.
revoke all on table public.swap_offers, public.swap_offer_versions,
  public.swap_offer_items, public.swap_offer_cash_terms,
  public.swap_offer_acceptances, public.swap_offer_events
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
  v_target_owner uuid;
  v_target_status text;
  v_target_published timestamptz;
  v_target_expires timestamptz;
  v_target_deleted timestamptz;
  v_current_version integer;
  v_current_creator uuid;
  v_version_id uuid;
  v_expires timestamptz;
  v_item jsonb;
  v_listing_id uuid;
  v_giver uuid;
  v_listing_owner uuid;
  v_listing_status text;
  v_listing_published timestamptz;
  v_listing_expires timestamptz;
  v_listing_deleted timestamptz;
  v_snapshot text;
  v_position integer;
  v_proposer_count integer := 0;
  v_recipient_count integer := 0;
  v_total integer := 0;
  v_payer uuid;
  v_payee uuid;
  v_amount bigint;
  v_side text;
begin
  if v_user is null then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array'
     or pg_catalog.jsonb_array_length(p_items) not between 2 and 10 then
    raise exception using errcode = '22023', message = 'Offer requires 2 to 10 listing items';
  end if;

  if p_offer_id is null then
    if p_target_listing_id is null then
      raise exception using errcode = '22023', message = 'Target listing is required';
    end if;
    select l.owner_id, l.status, l.published_at, l.expires_at, l.deleted_at
      into v_target_owner, v_target_status, v_target_published, v_target_expires, v_target_deleted
    from public.listings l
    where l.id = p_target_listing_id
    for update;
    if not found or v_target_owner = v_user then
      raise exception using errcode = '22023', message = 'Target listing is unavailable';
    end if;
    if v_target_status <> 'active' or v_target_published is null
       or v_target_deleted is not null
       or (v_target_expires is not null and v_target_expires <= pg_catalog.now()) then
      raise exception using errcode = '22023', message = 'Target listing is not active';
    end if;
    v_offer_id := gen_random_uuid();
    v_expires := pg_catalog.least(
      pg_catalog.coalesce(p_expires_at, pg_catalog.now() + interval '7 days'),
      pg_catalog.coalesce(v_target_expires, pg_catalog.now() + interval '7 days'),
      pg_catalog.now() + interval '7 days'
    );
    if v_expires <= pg_catalog.now() then
      raise exception using errcode = '22023', message = 'Invalid offer expiry';
    end if;
    insert into public.swap_offers(id,target_listing_id,proposer_id,recipient_id,status,current_version_no,expires_at)
    values (v_offer_id,p_target_listing_id,v_user,v_target_owner,'pending',1,v_expires);
  else
    select o.target_listing_id, o.proposer_id, o.recipient_id, o.current_version_no,
           v.created_by, o.expires_at
      into p_target_listing_id, v_listing_owner, v_target_owner, v_current_version,
           v_current_creator, v_expires
    from public.swap_offers o
    join public.swap_offer_versions v
      on v.offer_id=o.id and v.version_no=o.current_version_no
    where o.id=p_offer_id
      and (o.proposer_id=v_user or o.recipient_id=v_user)
      and o.status in ('pending','countered')
    for update of o;
    if not found or v_current_creator = v_user or v_expires <= pg_catalog.now() then
      raise exception using errcode = '22023', message = 'Offer cannot be countered';
    end if;
    v_offer_id := p_offer_id;
    v_proposer_count := 0;
    v_recipient_count := 0;
  end if;

  -- Lock every referenced listing in stable UUID order before validating ownership.
  for v_listing_id in
    select distinct (x.value->>'listing_id')::uuid
    from pg_catalog.jsonb_array_elements(p_items) x(value)
    order by 1
  loop
    perform 1 from public.listings l where l.id=v_listing_id for update;
    if not found then
      raise exception using errcode = '22023', message = 'An offered listing does not exist';
    end if;
  end loop;

  select o.proposer_id, o.recipient_id into v_listing_owner, v_target_owner
  from public.swap_offers o where o.id=v_offer_id;

  v_position := 0;
  for v_item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    v_position := v_position + 1;
    if pg_catalog.jsonb_typeof(v_item) <> 'object'
       or not (v_item ? 'listing_id') or not (v_item ? 'giver') then
      raise exception using errcode = '22023', message = 'Malformed offer item';
    end if;
    v_listing_id := (v_item->>'listing_id')::uuid;
    v_side := v_item->>'giver';
    if v_side = 'proposer' then v_giver := v_listing_owner;
    elsif v_side = 'recipient' then v_giver := v_target_owner;
    else raise exception using errcode = '22023', message = 'Invalid giver side';
    end if;

    select l.owner_id,l.status,l.published_at,l.expires_at,l.deleted_at,l.title
      into v_listing_owner,v_listing_status,v_listing_published,v_listing_expires,v_listing_deleted,v_snapshot
    from public.listings l where l.id=v_listing_id;
    if not found or v_listing_owner <> v_giver
       or v_listing_status <> 'active' or v_listing_published is null
       or v_listing_deleted is not null
       or (v_listing_expires is not null and v_listing_expires <= pg_catalog.now())
       or exists (select 1 from kala_private.swap_offer_listing_locks k where k.listing_id=v_listing_id) then
      raise exception using errcode = '22023', message = 'An offered listing is not available to its giver';
    end if;

    if v_giver = (select o.proposer_id from public.swap_offers o where o.id=v_offer_id)
      then v_proposer_count := v_proposer_count + 1;
    else v_recipient_count := v_recipient_count + 1;
    end if;
    insert into public.swap_offer_items(version_id,listing_id,giver_id,snapshot_title,position)
    values (null,v_listing_id,v_giver,v_snapshot,v_position);
  end loop;

  if v_proposer_count < 1 or v_recipient_count < 1 then
    raise exception using errcode = '22023', message = 'Both sides must contribute at least one listing';
  end if;
  if not exists (
    select 1 from pg_catalog.jsonb_array_elements(p_items) x(value)
    where (x.value->>'listing_id')::uuid = (select o.target_listing_id from public.swap_offers o where o.id=v_offer_id)
      and x.value->>'giver'='recipient'
  ) then
    raise exception using errcode = '22023', message = 'The target listing must remain on recipient side';
  end if;

  -- Replace temporary null version references in the rows inserted above by
  -- creating the version first in the corrected implementation below.
  raise exception using errcode = 'XX000', message = 'Internal migration draft guard: version insert ordering not finalized';
end;
$function$;

-- The RPC implementation is completed in the next migration revision before
-- any environment can apply this draft. No public wrapper is granted yet.

commit;
