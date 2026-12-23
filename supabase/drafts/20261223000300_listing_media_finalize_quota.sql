-- DRAFT ONLY — not applied to the connected Supabase project.
-- Atomic per-user quota for UUID listing media finalization.
-- Requires 20261223000200_listing_media_reservations_and_finalization.sql.

begin;

create table kala_private.listing_media_finalize_rate_limits (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count between 1 and 11)
);
revoke all on kala_private.listing_media_finalize_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on kala_private.listing_media_finalize_rate_limits to service_role;
grant usage on schema kala_private to service_role;

create or replace function public.consume_listing_media_finalize_quota(p_owner_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog
as $quota$
declare
  v_now timestamptz := clock_timestamp();
  v_count integer;
begin
  if p_owner_id is null then
    raise exception 'Invalid listing media quota identity' using errcode = '22023';
  end if;

  insert into kala_private.listing_media_finalize_rate_limits(owner_id, window_started_at, request_count)
  values (p_owner_id, v_now, 1)
  on conflict (owner_id) do update
    set window_started_at = case
          when kala_private.listing_media_finalize_rate_limits.window_started_at <= v_now - interval '1 minute'
            then v_now
          else kala_private.listing_media_finalize_rate_limits.window_started_at
        end,
        request_count = case
          when kala_private.listing_media_finalize_rate_limits.window_started_at <= v_now - interval '1 minute'
            then 1
          else least(kala_private.listing_media_finalize_rate_limits.request_count + 1, 11)
        end
  returning request_count into v_count;

  return v_count <= 10;
end
$quota$;

revoke all on function public.consume_listing_media_finalize_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_listing_media_finalize_quota(uuid) to service_role;

commit;
