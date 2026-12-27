-- DESIGN DRAFT ONLY — NOT A SUPABASE MIGRATION.
-- Do not apply to production or beta projects without explicit owner approval.
-- Stores only the authenticated webhook event ID and delivery state.
-- Never store phone numbers, OTP values, provider payloads, or secrets here.

create table if not exists public.sms_webhook_events (
  event_id text primary key
    check (length(event_id) between 1 and 256)
    check (event_id ~ '^[!-~]{1,256}$'),
  status text not null
    check (status in ('processing', 'sent', 'uncertain')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sms_webhook_events enable row level security;

-- No direct client access. Edge Function uses the server-only service_role.
revoke all on table public.sms_webhook_events from public, anon, authenticated;
grant select, insert, update on table public.sms_webhook_events to service_role;

-- Atomic first-writer-wins claim.
-- INSERT ... ON CONFLICT ensures concurrent requests cannot both receive
-- 'claimed'. Existing rows return their persisted state.
create or replace function public.claim_sms_webhook_event(p_event_id text)
returns text
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_status text;
begin
  if p_event_id is null
     or length(p_event_id) not between 1 and 256
     or p_event_id !~ '^[!-~]{1,256}$' then
    raise exception 'invalid_event_id' using errcode = '22023';
  end if;

  insert into public.sms_webhook_events (event_id, status)
  values (p_event_id, 'processing')
  on conflict (event_id) do nothing;

  if found then
    return 'claimed';
  end if;

  select e.status
    into v_status
    from public.sms_webhook_events as e
   where e.event_id = p_event_id;

  return coalesce(v_status, 'unavailable');
end;
$function$;

-- State transitions are intentionally one-way from processing.
-- No automatic reset/release operation is provided.
create or replace function public.mark_sms_webhook_sent(p_event_id text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  update public.sms_webhook_events
     set status = 'sent',
         updated_at = now()
   where event_id = p_event_id
     and status = 'processing';

  return found;
end;
$function$;

create or replace function public.mark_sms_webhook_uncertain(p_event_id text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  update public.sms_webhook_events
     set status = 'uncertain',
         updated_at = now()
   where event_id = p_event_id
     and status = 'processing';

  return found;
end;
$function$;

-- Functions default to PUBLIC EXECUTE in PostgreSQL; explicitly close that.
revoke all on function public.claim_sms_webhook_event(text) from public, anon, authenticated;
revoke all on function public.mark_sms_webhook_sent(text) from public, anon, authenticated;
revoke all on function public.mark_sms_webhook_uncertain(text) from public, anon, authenticated;

grant execute on function public.claim_sms_webhook_event(text) to service_role;
grant execute on function public.mark_sms_webhook_sent(text) to service_role;
grant execute on function public.mark_sms_webhook_uncertain(text) to service_role;

-- Operational invariants:
-- 1) Never delete 'processing' or 'uncertain' automatically.
-- 2) Do not configure TTL until Supabase webhook retry horizons are verified.
-- 3) Reconcile uncertain events against provider delivery records before any
--    operator-approved state change; never blindly reset them to processing.
-- 4) The Edge Function must use service_role only server-side, never in browser code.
-- 5) Apply only through a reviewed migration after local PostgreSQL integration
--    tests and Supabase security review. This file is not an executable migration.
