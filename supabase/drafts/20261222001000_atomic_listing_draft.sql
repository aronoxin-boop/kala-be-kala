-- DRAFT ONLY — NOT APPLIED TO THE CONNECTED SUPABASE PROJECT.
-- Atomic creation of a listing draft and all child terms.
-- The exposed public RPC is SECURITY INVOKER; its implementation lives in
-- the non-exposed kala_private schema and derives ownership only from auth.uid().

begin;

alter table public.listings
  add column if not exists offered_item text,
  add column if not exists category_attributes_version smallint not null default 1
    check (category_attributes_version between 1 and 32767);

grant select (category_attributes_version) on public.listings to anon, authenticated;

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

-- Replace only the draft RPCs in dependency order so the validator return type
-- and function signature can evolve safely in disposable/local environments.
drop function if exists public.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb,smallint);
drop function if exists public.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb);
drop function if exists kala_private.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb,smallint);
drop function if exists kala_private.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb);
drop function if exists kala_private.validate_listing_category_attributes(text,jsonb);

-- Server-side category attribute schema. Client validation is only a convenience;
-- this function is the authoritative allowlist/type/range/enum boundary.
create or replace function kala_private.validate_listing_category_attributes(
  p_category_slug text,
  p_attributes jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = pg_catalog
as $function$
declare
  v_schema jsonb;
  v_key text;
  v_value jsonb;
  v_rule jsonb;
  v_text text;
  v_number numeric;
  v_normalized jsonb := '{}'::jsonb;
begin
  if p_attributes is null or jsonb_typeof(p_attributes) <> 'object'
     or (select count(*) from pg_catalog.jsonb_object_keys(p_attributes)) > 12 then
    raise exception using errcode = '22023', message = 'Invalid category attributes object';
  end if;

  v_schema := case p_category_slug
    when 'real-estate' then '{
      "property_type":{"type":"select","options":["land","apartment","house","shop","farm","other"]},
      "area_m2":{"type":"number","min":0,"max":1000000},
      "land_area_m2":{"type":"number","min":0,"max":100000000},
      "bedrooms":{"type":"number","min":0,"max":100},
      "deed_status":{"type":"select","options":["six_dang","single_page","endowment","contract","other"]},
      "property_condition":{"type":"select","options":["new","used","needs_repair"]}
    }'::jsonb
    when 'vehicles' then '{
      "make":{"type":"text","maxLength":60},"model":{"type":"text","maxLength":80},
      "year":{"type":"number","min":1300,"max":1600},
      "mileage_km":{"type":"number","min":0,"max":10000000},
      "body_condition":{"type":"select","options":["clean","painted","partial_damage","unknown"]},
      "gearbox":{"type":"select","options":["manual","automatic","other"]},
      "fuel_type":{"type":"select","options":["petrol","diesel","hybrid","electric","other"]}
    }'::jsonb
    when 'digital' then '{
      "device_type":{"type":"select","options":["mobile","laptop","tablet","console","camera","other"]},
      "brand":{"type":"text","maxLength":60},"model":{"type":"text","maxLength":80},
      "storage_gb":{"type":"number","min":0,"max":100000},
      "device_condition":{"type":"select","options":["new","like_new","used","repair_needed"]},
      "warranty":{"type":"select","options":["active","expired","none"]}
    }'::jsonb
    when 'home-appliances' then '{
      "appliance_type":{"type":"text","maxLength":80},"brand":{"type":"text","maxLength":60},
      "model":{"type":"text","maxLength":80},"age_years":{"type":"number","min":0,"max":100},
      "condition":{"type":"select","options":["new","like_new","used","repair_needed"]},
      "warranty":{"type":"select","options":["active","expired","none"]}
    }'::jsonb
    when 'agriculture-industry' then '{
      "equipment_type":{"type":"text","maxLength":100},"brand":{"type":"text","maxLength":60},
      "model":{"type":"text","maxLength":80},"manufacture_year":{"type":"number","min":1300,"max":1600},
      "capacity":{"type":"text","maxLength":80},"power_kw":{"type":"number","min":0,"max":100000},
      "condition":{"type":"select","options":["new","working","needs_repair"]}
    }'::jsonb
    when 'business' then '{
      "business_type":{"type":"text","maxLength":100},"activity_years":{"type":"number","min":0,"max":200},
      "area_m2":{"type":"number","min":0,"max":1000000},
      "ownership_type":{"type":"select","options":["owned","rented","partnership","other"]},
      "license_status":{"type":"select","options":["valid","pending","not_required","unknown"]}
    }'::jsonb
    when 'other' then '{
      "item_type":{"type":"text","maxLength":100},"brand":{"type":"text","maxLength":60},
      "model":{"type":"text","maxLength":80},
      "condition":{"type":"select","options":["new","like_new","used","needs_repair","not_applicable"]}
    }'::jsonb
    else null
  end;
  if v_schema is null then
    raise exception using errcode = '22023', message = 'Unknown category attribute schema';
  end if;

  for v_key, v_value in select key, value from jsonb_each(p_attributes) loop
    v_rule := v_schema -> v_key;
    if v_rule is null or jsonb_typeof(v_value) not in ('string','number') then
      raise exception using errcode = '22023', message = 'Unknown or malformed category attribute';
    end if;
    if v_rule ->> 'type' = 'number' then
      if jsonb_typeof(v_value) <> 'number' then
        raise exception using errcode = '22023', message = 'Category attribute must be numeric';
      end if;
      v_number := (v_value #>> '{}')::numeric;
      if v_number <> trunc(v_number) or v_number < (v_rule ->> 'min')::numeric
         or v_number > (v_rule ->> 'max')::numeric then
        raise exception using errcode = '22023', message = 'Category attribute is outside allowed range';
      end if;
    else
      if jsonb_typeof(v_value) <> 'string' then
        raise exception using errcode = '22023', message = 'Category attribute must be text';
      end if;
      v_text := btrim(v_value #>> '{}');
      if char_length(v_text) = 0 or char_length(v_text) > coalesce((v_rule ->> 'maxLength')::integer, 120) then
        raise exception using errcode = '22023', message = 'Category attribute text length is invalid';
      end if;
      if v_rule ->> 'type' = 'select'
         and not ((v_rule -> 'options') @> to_jsonb(v_text)) then
        raise exception using errcode = '22023', message = 'Category attribute option is invalid';
      end if;
      v_normalized := v_normalized || pg_catalog.jsonb_build_object(v_key, v_text);
    end if;
    if v_rule ->> 'type' = 'number' then
      v_normalized := v_normalized || pg_catalog.jsonb_build_object(v_key, v_value);
    end if;
  end loop;
  return v_normalized;
end;
$function$;
revoke all on function kala_private.validate_listing_category_attributes(text,jsonb)
  from public, anon, authenticated;

create or replace function kala_private.create_listing_draft(
  p_title text,
  p_category_slug text,
  p_province text,
  p_city text,
  p_offered_item text,
  p_description text,
  p_wants text[],
  p_cash_direction text,
  p_cash_amount_minor bigint,
  p_category_attributes jsonb default '{}'::jsonb,
  p_category_attributes_version smallint default 1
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
  v_category_attributes jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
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

  if p_category_attributes_version is distinct from 1 then
    raise exception using errcode = '22023', message = 'Unsupported category attributes version';
  end if;
  v_category_attributes := kala_private.validate_listing_category_attributes(
    p_category_slug, coalesce(p_category_attributes, '{}'::jsonb)
  );

  if p_cash_direction is null or p_cash_direction not in ('none', 'owner_pays', 'owner_receives') then
    raise exception using errcode = '22023', message = 'Invalid cash direction';
  end if;
  if (p_cash_direction = 'none' and p_cash_amount_minor is not null)
     or (p_cash_direction <> 'none' and
         (p_cash_amount_minor is null or p_cash_amount_minor <= 0)) then
    raise exception using errcode = '22023', message = 'Invalid cash amount';
  end if;

  insert into public.listings (
    owner_id, category_id, category_attributes, category_attributes_version, title, offered_item, description,
    province_name, city_name, status, published_at, deleted_at
  ) values (
    v_user_id, v_category_id, v_category_attributes, p_category_attributes_version, btrim(p_title), btrim(p_offered_item),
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
  text, text, text, text, text, text, text[], text, bigint, jsonb, smallint
) owner to postgres;

revoke all on function kala_private.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint, jsonb, smallint
) from public, anon, authenticated;
grant usage on schema kala_private to authenticated;
grant execute on function kala_private.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint, jsonb, smallint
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
  p_cash_amount_minor bigint,
  p_category_attributes jsonb default '{}'::jsonb,
  p_category_attributes_version smallint default 1
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.create_listing_draft(
    p_title, p_category_slug, p_province, p_city, p_offered_item,
    p_description, p_wants, p_cash_direction, p_cash_amount_minor,
    p_category_attributes, p_category_attributes_version
  );
$function$;

revoke all on function public.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint, jsonb, smallint
) from public, anon, authenticated;
grant execute on function public.create_listing_draft(
  text, text, text, text, text, text, text[], text, bigint, jsonb, smallint
) to authenticated;

commit;
