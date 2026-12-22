-- DRAFT ONLY — NOT APPLIED TO THE CONNECTED SUPABASE PROJECT.
-- Atomic creation of a listing draft and all child terms.
-- The exposed public RPC is SECURITY INVOKER; its implementation lives in
-- the non-exposed kala_private schema and derives ownership only from auth.uid().

begin;

alter table public.listings
  add column if not exists offered_item text;

alter table public.listings
  drop constraint if exists listings_title_check,
  drop constraint if exists listings_description_check,
  drop constraint if exists listings_province_name_check,
  drop constraint if exists listings_city_name_check,
  drop constraint if exists listings_offered_item_check;

alter table public.listings
  add constraint listings_title_check
    check (char_length(btrim(title)) between 5 and 100),
  add constraint listings_description_check
    check (char_length(description) <= 3000),
  add constraint listings_province_name_check
    check (char_length(btrim(province_name)) between 2 and 60),
  add constraint listings_city_name_check
    check (char_length(btrim(city_name)) between 2 and 60),
  add constraint listings_offered_item_check
    check (char_length(btrim(offered_item)) between 2 and 160);

-- Remove every direct client INSERT path, including column-level grants.
revoke insert on table public.listings, public.listing_wants,
  public.listing_cash_terms from public, anon, authenticated;
revoke insert (owner_id, category_id, title, offered_item, description,
  province_name, city_name, status) on public.listings from authenticated;
revoke insert (listing_id, category_id, want_type, description, priority)
  on public.listing_wants from authenticated;
revoke insert (listing_id, direction, amount_minor, currency_code)
  on public.listing_cash_terms from authenticated;

create or replace function kala_private.create_listing_draft(
  p_title text,
  p_category_slug text,
  p_province text,
  p_city text,
  p_offered_item text,
  p_description text,
  p_wants text[],
  p_cash_direction text,
  p_cash_amount_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
  v_category_id bigint;
  v_listing_id uuid;
  v_want text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;

  if not exists (select 1 from public.profiles p where p.id = v_user_id) then
    raise exception using errcode = '23503', message = 'A profile is required before creating a listing';
  end if;

  if p_title is null or char_length(btrim(p_title)) not between 5 and 100 then
    raise exception using errcode = '22023', message = 'Invalid listing title';
  end if;
  if p_province is null or char_length(btrim(p_province)) not between 2 and 60
     or p_city is null or char_length(btrim(p_city)) not between 2 and 60 then
    raise exception using errcode = '22023', message = 'Invalid listing location';
  end if;
  if p_offered_item is null or char_length(btrim(p_offered_item)) not between 2 and 160 then
    raise exception using errcode = '22023', message = 'Invalid offered item';
  end if;
  if p_description is null or char_length(p_description) > 3000 then
    raise exception using errcode = '22023', message = 'Invalid listing description';
  end if;
  if p_wants is null or pg_catalog.cardinality(p_wants) not between 1 and 5 then
    raise exception using errcode = '22023', message = 'Between one and five wants are required';
  end if;

  foreach v_want in array p_wants loop
    if v_want is null or char_length(btrim(v_want)) not between 2 and 160 then
      raise exception using errcode = '22023', message = 'Invalid wanted item';
    end if;
  end loop;

  select c.id into v_category_id
  from public.categories c
  where c.slug = p_category_slug and c.is_active = true;

  if v_category_id is null then
    raise exception using errcode = '22023', message = 'Unknown or inactive category';
  end if;

  if p_cash_direction is null or p_cash_direction not in ('none', 'owner_pays', 'owner_receives') then
    raise exception using errcode = '22023', message = 'Invalid cash direction';
  end if;
  if (p_cash_direction = 'none' and p_cash_amount_minor is not null)
     or (p_cash_direction <> 'none' and
         (p_cash_amount_minor is null or p_cash_amount_minor <= 0)) then
    raise exception using errcode = '22023', message = 'Invalid cash amount';
  end if;

  insert into public.listings (
    owner_id, category_id, title, offered_item, description,
    province_name, city_name, status, published_at, deleted_at
  ) values (
    v_user_id, v_category_id, btrim(p_title), btrim(p_offered_item),
    p_description, btrim(p_province), btrim(p_city), 'draft', null, null
  )
  returning id into v_listing_id;

  foreach v_want in array p_wants loop
    insert into public.listing_wants (
      listing_id, category_id, want_type, description, priority
    ) values (
      v_listing_id, null, 'specific_item', btrim(v_want), 0
    );
  end loop;

  insert into public.listing_cash_terms (
    listing_id, direction, amount_minor, currency_code
  ) values (
    v_listing_id, p_cash_direction, p_cash_amount_minor, 'IRR'
  );

  return v_listing_id;
end;
$function$;

alter function kala_private.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint
) owner to postgres;

revoke all on function kala_private.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint
) from public, anon, authenticated;
grant usage on schema kala_private to authenticated;
grant execute on function kala_private.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint
) to authenticated;

-- PostgREST-facing wrapper. It has no elevated privileges of its own.
create or replace function public.create_listing_draft(
  p_title text,
  p_category_slug text,
  p_province text,
  p_city text,
  p_offered_item text,
  p_description text,
  p_wants text[],
  p_cash_direction text,
  p_cash_amount_minor bigint
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.create_listing_draft(
    p_title, p_category_slug, p_province, p_city, p_offered_item,
    p_description, p_wants, p_cash_direction, p_cash_amount_minor
  );
$function$;

revoke all on function public.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint
) from public, anon, authenticated;
grant execute on function public.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint
) to authenticated;

commit;
