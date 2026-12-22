-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Atomic per-user quota for the authenticated media deletion endpoint.
-- Depends on the private schema and Auth users table created by prior drafts.

begin;

create table if not exists kala_private.ad_media_delete_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count between 1 and 11)
);

revoke all on kala_private.ad_media_delete_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on kala_private.ad_media_delete_rate_limits to service_role;
grant usage on schema kala_private to service_role;

create or replace function public.consume_ad_media_delete_quota(p_user_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $quota$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'Invalid deletion quota identity' using errcode = '22023';
  end if;

  insert into kala_private.ad_media_delete_rate_limits(user_id, window_started_at, request_count)
  values (p_user_id, v_now, 1)
  on conflict (user_id) do update
    set window_started_at = case
          when kala_private.ad_media_delete_rate_limits.window_started_at <= v_now - interval '1 minute'
            then v_now
          else kala_private.ad_media_delete_rate_limits.window_started_at
        end,
        request_count = case
          when kala_private.ad_media_delete_rate_limits.window_started_at <= v_now - interval '1 minute'
            then 1
          else least(kala_private.ad_media_delete_rate_limits.request_count + 1, 11)
        end
  returning request_count into v_count;

  return v_count <= 10;
end
$quota$;

revoke all on function public.consume_ad_media_delete_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_ad_media_delete_quota(uuid) to service_role;

commit;

-- This is a fixed one-minute per-user window. The Edge Function must verify
-- the JWT first and must pass only auth.getUser(...).user.id to this RPC.
-- A denied call returns false and should produce HTTP 429 + Retry-After.
