\set ON_ERROR_STOP on

-- Disposable PostgreSQL fixture only; run after phase1_core_schema.sql and
-- 20261222001000_atomic_listing_draft.sql.
insert into auth.users (id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')
on conflict (id) do nothing;

insert into public.profiles (id, display_name) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','کاربر الف'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','کاربر ب'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','کاربر ج')
on conflict (id) do nothing;

-- The RPC must not be callable by anon and no client role may insert rows directly.
do $$
begin
  if has_function_privilege('anon',
    'public.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb,smallint)',
    'EXECUTE') then
    raise exception 'anon can execute the listing draft RPC';
  end if;
  if not has_function_privilege('authenticated',
    'public.create_listing_draft(text,text,text,text,text,text,text[],text,bigint,jsonb,smallint)',
    'EXECUTE') then
    raise exception 'authenticated cannot execute the listing draft RPC';
  end if;
  if has_column_privilege('authenticated','public.listings','category_attributes','INSERT')
     or has_column_privilege('authenticated','public.listings','category_attributes','UPDATE')
     or has_column_privilege('authenticated','public.listings','category_attributes_version','INSERT')
     or has_column_privilege('authenticated','public.listings','category_attributes_version','UPDATE') then
    raise exception 'authenticated can directly mutate category attributes';
  end if;
  if has_table_privilege('authenticated','public.listings','INSERT')
     or has_column_privilege('authenticated','public.listings','title','INSERT')
     or has_table_privilege('authenticated','public.listing_wants','INSERT')
     or has_table_privilege('authenticated','public.listing_cash_terms','INSERT') then
    raise exception 'authenticated retains a direct listing INSERT path';
  end if;
end $$;

-- User A creates one complete draft through a single RPC.
set session authorization authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":false}',false);
select public.create_listing_draft(
  'زمین کشاورزی برای معاوضه',
  'real-estate',
  'خوزستان',
  'مسجدسلیمان',
  'زمین کشاورزی یک هکتاری',
  'توضیحات تکمیلی درباره موقعیت و شرایط زمین.',
  array['خودرو سواری','تجهیزات کشاورزی'],
  'owner_receives',
  250000000,
  '{"property_type":"farm","land_area_m2":10000}'::jsonb
) as a_listing_id \gset
select set_config('test.a_listing_id', :'a_listing_id', false);

do $$
declare
  v_count integer;
  v_owner uuid;
  v_status text;
  v_offered text;
  v_cash bigint;
  v_attributes jsonb;
  v_attributes_version smallint;
begin
  select owner_id, status, offered_item, category_attributes, category_attributes_version
    into v_owner, v_status, v_offered, v_attributes, v_attributes_version
  from public.listings where id = current_setting('test.a_listing_id')::uuid;
  if v_owner <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid
     or v_status <> 'draft'
     or v_offered <> 'زمین کشاورزی یک هکتاری' then
    raise exception 'Draft ownership/status/offered item was not safely derived';
  end if;
  select count(*) into v_count from public.listing_wants
  where listing_id = current_setting('test.a_listing_id')::uuid;
  if v_count <> 2 then raise exception 'Expected exactly two wants'; end if;
  select amount_minor into v_cash from public.listing_cash_terms
  where listing_id = current_setting('test.a_listing_id')::uuid and direction='owner_receives';
  if v_cash <> 250000000 then raise exception 'Cash terms were not persisted'; end if;
  if v_attributes <> '{"property_type":"farm","land_area_m2":10000}'::jsonb then
    raise exception 'Category attributes were not persisted';
  end if;
  if v_attributes_version <> 1 then
    raise exception 'Category attributes version was not persisted';
  end if;
end $$;

-- Direct INSERT is blocked even for the owner.
do $$
begin
  begin
    insert into public.listings(owner_id,category_id,title,offered_item,description,
      province_name,city_name,status)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      (select id from public.categories where slug='real-estate'),
      'ثبت مستقیم ناامن','زمین','توضیحات کافی برای تست.',
      'خوزستان','مسجدسلیمان','draft');
    raise exception 'Direct listing INSERT unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
end $$;

-- User B cannot see A's private draft.
reset session authorization;
set session authorization authenticated;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated","is_anonymous":false}',false);
do $$
declare n integer;
begin
  select count(*) into n from public.listings
  where id = current_setting('test.a_listing_id')::uuid;
  if n <> 0 then raise exception 'User B can read A private draft'; end if;
end $$;

-- Return to postgres for controlled invalid-input and rollback cases.
reset session authorization;
select set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',false);
select set_config('request.jwt.claims','{"sub":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","role":"authenticated","is_anonymous":false}',false);

do $$
declare
  v_before integer;
  v_after integer;
  v_trigger_failed boolean := false;
  v_trimmed_listing_id uuid;
  v_trimmed_make text;
begin
  select count(*) into v_before from public.listings;

  -- Missing profile must fail.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',array['خودرو'],'none',null
    );
    raise exception 'User without profile unexpectedly created a draft';
  exception when foreign_key_violation then null;
  end;
  perform set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
  perform set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated","is_anonymous":false}',false);

  -- Zero and six wants are rejected server-side.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',array[]::text[],'none',null
    );
    raise exception 'Zero wants unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',
      array['۱','۲','۳','۴','۵','۶'],'none',null
    );
    raise exception 'Six wants unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Unknown/inactive categories and malformed cash terms are rejected.
  update public.categories set is_active=false where slug='vehicles';
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',array['خودرو'],'none',null
    );
    raise exception 'Inactive category unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  update public.categories set is_active=true where slug='vehicles';

  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',array['خودرو'],'none',100
    );
    raise exception 'Cash amount with none direction unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
      'دارایی معتبر','',array['خودرو'],'owner_pays',null
    );
    raise exception 'Missing cash amount unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Category-specific allowlists, scalar types, ranges and select options are server-enforced.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"make":"پژو","unexpected":"value"}'::jsonb
    );
    raise exception 'Unknown category attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"year":"1398"}'::jsonb
    );
    raise exception 'Text value for numeric attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"year":1800}'::jsonb
    );
    raise exception 'Out-of-range year unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"gearbox":"telepathic"}'::jsonb
    );
    raise exception 'Unknown select option unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Every supported category accepts representative, allowlisted attributes.
  perform public.create_listing_draft(
    'ملک برای معاوضه','real-estate','خوزستان','اهواز','زمین کشاورزی','',
    array['خودرو'],'none',null,
    '{"property_type":"farm","land_area_m2":10000}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'خودرو برای معاوضه','vehicles','خوزستان','اهواز','خودرو سالم','',
    array['زمین'],'none',null,
    '{"make":"Peugeot","year":1400,"gearbox":"manual"}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'لپ‌تاپ برای معاوضه','digital','خوزستان','اهواز','لپ‌تاپ سالم','',
    array['گوشی'],'none',null,
    '{"device_type":"laptop","brand":"Lenovo","storage_gb":512}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'یخچال برای معاوضه','home-appliances','خوزستان','اهواز','یخچال سالم','',
    array['تلویزیون'],'none',null,
    '{"appliance_type":"refrigerator","condition":"used"}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'تراکتور برای معاوضه','agriculture-industry','خوزستان','اهواز','تراکتور سالم','',
    array['زمین'],'none',null,
    '{"equipment_type":"tractor","power_kw":75,"condition":"working"}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'مغازه برای معاوضه','business','خوزستان','اهواز','مغازه فعال','',
    array['خودرو'],'none',null,
    '{"business_type":"grocery","activity_years":5,"ownership_type":"rented"}'::jsonb,1::smallint
  );
  perform public.create_listing_draft(
    'ابزار برای معاوضه','other','خوزستان','اهواز','ابزار سالم','',
    array['کالا'],'none',null,
    '{"item_type":"tool","condition":"used"}'::jsonb,1::smallint
  );

  -- Text values are canonicalized at the server boundary before persistence.
  v_trimmed_listing_id := public.create_listing_draft(
    'خودرو برای معاوضه','vehicles','خوزستان','اهواز',
    'خودرو سالم','',array['زمین'],'none',null,
    '{"make":"  Peugeot  "}'::jsonb,1::smallint
  );
  select category_attributes ->> 'make' into v_trimmed_make
  from public.listings where id = v_trimmed_listing_id;
  if v_trimmed_make <> 'Peugeot' then
    raise exception 'Category attribute text was not normalized before persistence';
  end if;

  -- Unknown schema versions are rejected by the server.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,'{}'::jsonb,2::smallint
    );
    raise exception 'Unsupported category attribute version unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- JSONB attribute validation must reject nulls, booleans, arrays and blank text.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"year":null}'::jsonb
    );
    raise exception 'JSON null category attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"year":true}'::jsonb
    );
    raise exception 'Boolean category attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '[]'::jsonb
    );
    raise exception 'Array category attributes unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"make":"   "}'::jsonb
    );
    raise exception 'Blank category attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Reject unknown keys, invalid enum values, fractional integers, and oversized objects.
  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"make":"Toyota","unexpected":"value"}'::jsonb
    );
    raise exception 'Unknown category attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"gearbox":"telepathic"}'::jsonb
    );
    raise exception 'Unknown enum option unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      '{"year":1400.5}'::jsonb
    );
    raise exception 'Fractional integer attribute unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.create_listing_draft(
      'عنوان معتبر آگهی','vehicles','خوزستان','مسجدسلیمان',
      'خودرو','',array['زمین'],'none',null,
      (select jsonb_object_agg('k' || n, to_jsonb(n::text))
       from generate_series(1,13) as generated(n))
    );
    raise exception 'Oversized category attribute object unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Set the rollback baseline after successful category coverage cases.
  select count(*) into v_before from public.listings;

  -- Force a child-row failure and verify the parent row rolls back.
  execute $ddl$
    create or replace function public.test_fail_listing_want_insert()
    returns trigger language plpgsql as $trigger$
    begin
      if new.description = 'FORCE_FAIL' then
        raise exception using errcode='75001', message='forced child insert failure';
      end if;
      return new;
    end;
    $trigger$
  $ddl$;
  execute 'create trigger test_fail_listing_want_insert before insert on public.listing_wants for each row execute function public.test_fail_listing_want_insert()';

  begin
    perform public.create_listing_draft(
        'عنوان معتبر آگهی','real-estate','خوزستان','مسجدسلیمان',
        'دارایی معتبر','',array['FORCE_FAIL'],'none',null
    );
  exception when sqlstate '75001' then
    v_trigger_failed := true;
  end;
  if not v_trigger_failed then
    raise exception 'Forced child insert failure did not occur';
  end if;

  execute 'drop trigger test_fail_listing_want_insert on public.listing_wants';
  execute 'drop function public.test_fail_listing_want_insert()';

  select count(*) into v_after from public.listings;
  if v_after <> v_before then
    raise exception 'Failed child insert left a partial parent listing';
  end if;
end $$;

select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated","is_anonymous":true}',false);
DO $$
BEGIN
  BEGIN
    PERFORM public.create_listing_draft(
      'عنوان معتبر آگهی','other','خوزستان','اهواز',
      'دارایی معتبر','',array['کالا'],'none',null
    );
    RAISE EXCEPTION 'Anonymous Auth unexpectedly created a listing draft';
  EXCEPTION WHEN SQLSTATE '28000' THEN NULL;
  END;
END $$;
select 'Atomic listing draft RPC tests passed.' as result;
