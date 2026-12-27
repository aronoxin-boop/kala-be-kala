#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_CONTAINER_ID:?POSTGRES_CONTAINER_ID is required}"
DB=(docker exec -i "$POSTGRES_CONTAINER_ID" psql -v ON_ERROR_STOP=1 -U postgres -d kala_test)

A_USER="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
B_USER="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
ASSET_ONE="90000000-0000-4000-8000-000000000001"
ASSET_TWO="90000000-0000-4000-8000-000000000002"
TARGET="90000000-0000-4000-8000-000000000003"

"${DB[@]}" <<SQL
insert into public.listings
  (id,owner_id,category_id,title,offered_item,description,province_name,city_name,status,published_at)
values
 ('$ASSET_ONE','$A_USER',(select id from public.categories where slug='digital'),
  'دارایی رقابت الف','موبایل','آگهی آزمایشی رقابت هم‌زمان','خوزستان','اهواز','active',pg_catalog.now()),
 ('$ASSET_TWO','$A_USER',(select id from public.categories where slug='vehicles'),
  'دارایی رقابت ب','خودرو','آگهی آزمایشی رقابت هم‌زمان','خوزستان','اهواز','active',pg_catalog.now()),
 ('$TARGET','$B_USER',(select id from public.categories where slug='real-estate'),
  'هدف مشترک رقابت','زمین','آگهی هدف مشترک برای آزمون هم‌زمانی','خوزستان','مسجدسلیمان','active',pg_catalog.now())
on conflict (id) do nothing;

drop trigger if exists test_pause_swap_listing_reservation on public.listings;
drop function if exists public.test_pause_swap_listing_reservation();
create function public.test_pause_swap_listing_reservation()
returns trigger
language plpgsql
as \$function\$
begin
  perform pg_catalog.pg_sleep(1.0);
  return new;
end;
\$function\$;
create trigger test_pause_swap_listing_reservation
before update of status on public.listings
for each row
when (old.id = '$TARGET'::uuid and old.status='active' and new.status='reserved')
execute function public.test_pause_swap_listing_reservation();
SQL

# Create two valid proposals that compete for the same recipient listing.
OFFER_IDS=$("${DB[@]}" -qAt <<SQL
\set ON_ERROR_STOP on
\set QUIET 1
set session authorization authenticated;
select set_config('request.jwt.claim.sub','$A_USER',false) as jwt \gset
select set_config('request.jwt.claims','{"sub":"$A_USER","role":"authenticated","is_anonymous":false}',false) as jwt_claims \gset
select public.submit_swap_offer(
 '$TARGET',null,
 '[{"listing_id":"$ASSET_ONE","giver":"proposer"},{"listing_id":"$TARGET","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
\echo :offer_id
select public.submit_swap_offer(
 '$TARGET',null,
 '[{"listing_id":"$ASSET_TWO","giver":"proposer"},{"listing_id":"$TARGET","giver":"recipient"}]'::jsonb,
 null,pg_catalog.now()+interval '2 days'
) as offer_id \gset
\echo :offer_id
SQL
)
OFFER_ONE="$(printf '%s\n' "$OFFER_IDS" | sed -n '1p')"
OFFER_TWO="$(printf '%s\n' "$OFFER_IDS" | sed -n '2p')"
if [[ ! "$OFFER_ONE" =~ ^[0-9a-f-]{36}$ || ! "$OFFER_TWO" =~ ^[0-9a-f-]{36}$ ]]; then
  echo "Could not capture two offer IDs: $OFFER_IDS" >&2
  exit 1
fi

# Proposer acceptance is committed for both proposals before the recipient race.
"${DB[@]}" <<SQL
set session authorization authenticated;
select set_config('request.jwt.claim.sub','$A_USER',false);
select set_config('request.jwt.claims','{"sub":"$A_USER","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer('$OFFER_ONE'::uuid);
select public.accept_swap_offer('$OFFER_TWO'::uuid);
reset session authorization;
SQL

# The first transaction pauses while holding the shared target listing row lock.
"${DB[@]}" >/tmp/barter-race-one.log 2>&1 <<SQL &
set session authorization authenticated;
select set_config('request.jwt.claim.sub','$B_USER',false);
select set_config('request.jwt.claims','{"sub":"$B_USER","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer('$OFFER_ONE'::uuid);
SQL
PID_ONE=$!
sleep 0.15
"${DB[@]}" >/tmp/barter-race-two.log 2>&1 <<SQL &
set session authorization authenticated;
select set_config('request.jwt.claim.sub','$B_USER',false);
select set_config('request.jwt.claims','{"sub":"$B_USER","role":"authenticated","is_anonymous":false}',false);
select public.accept_swap_offer('$OFFER_TWO'::uuid);
SQL
PID_TWO=$!

set +e
wait "$PID_ONE"
RC_ONE=$?
wait "$PID_TWO"
RC_TWO=$?
set -e

"${DB[@]}" -c "drop trigger if exists test_pause_swap_listing_reservation on public.listings; drop function if exists public.test_pause_swap_listing_reservation();" >/dev/null

if [[ "$RC_ONE" -eq 0 && "$RC_TWO" -eq 0 ]]; then
  echo "Race test failed: both competing offers were accepted." >&2
  cat /tmp/barter-race-one.log /tmp/barter-race-two.log >&2
  exit 1
fi
if [[ "$RC_ONE" -ne 0 && "$RC_TWO" -ne 0 ]]; then
  echo "Race test failed: neither competing offer was accepted." >&2
  cat /tmp/barter-race-one.log /tmp/barter-race-two.log >&2
  exit 1
fi

RESULT=$("${DB[@]}" -At -c "
select
 (select count(*) from public.swap_offers where id in ('$OFFER_ONE'::uuid,'$OFFER_TWO'::uuid) and status='accepted') || '|' ||
 (select count(*) from public.listings where id='$TARGET'::uuid and status='reserved') || '|' ||
 (select count(*) from kala_private.swap_offer_listing_locks where listing_id='$TARGET'::uuid) || '|' ||
 (select count(*) from public.swap_offer_acceptances a
   join public.swap_offer_versions v on v.id=a.version_id
   where v.offer_id in ('$OFFER_ONE'::uuid,'$OFFER_TWO'::uuid) and a.user_id='$B_USER'::uuid) || '|' ||
 (select count(*) from public.listings where id in ('$ASSET_ONE'::uuid,'$ASSET_TWO'::uuid) and status='active');
")
if [[ "$RESULT" != "1|1|1|1|1" ]]; then
  echo "Race test invariant failed; expected 1|1|1|1|1, got $RESULT" >&2
  cat /tmp/barter-race-one.log /tmp/barter-race-two.log >&2
  exit 1
fi

echo "Concurrent barter acceptance passed: exactly one offer reserved the shared listing."
