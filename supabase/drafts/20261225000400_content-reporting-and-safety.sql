-- DRAFT ONLY — not applied to the connected Supabase project.
-- Private abuse reporting for listings and offer-scoped chat messages.
-- Depends on phase1_core_schema.sql, swap_offer_engine.sql and offer_conversations.sql.

begin;

create table if not exists kala_private.ad_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('reviewer','admin')),
  is_enabled boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists kala_private.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete restrict,
  target_kind text not null check (target_kind in ('listing','message')),
  target_id uuid not null,
  reported_user_id uuid not null references auth.users(id) on delete restrict,
  reason_code text not null check (reason_code in (
    'sexualized_listing',
    'sexual_solicitation',
    'fetish_or_sexualized_exchange',
    'unwanted_sexual_message',
    'explicit_or_nudity',
    'harassment_or_pressure',
    'threat_or_blackmail',
    'minor_safety',
    'spam_or_scam',
    'other'
  )),
  details text check (details is null or char_length(btrim(details)) <= 1000),
  context_snapshot jsonb not null default '{}'::jsonb
    check (pg_catalog.octet_length(context_snapshot::text) <= 12000),
  priority text not null default 'normal'
    check (priority in ('normal','high','urgent')),
  status text not null default 'pending'
    check (status in ('pending','under_review','action_taken','dismissed')),
  resolution_action text check (resolution_action is null or resolution_action in (
    'hide_listing','hide_message','restrict_chat'
  )),
  resolution_note text check (resolution_note is null or char_length(btrim(resolution_note)) <= 1000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint content_reports_not_self check (reporter_id <> reported_user_id)
);

create index if not exists content_reports_queue_idx
  on kala_private.content_reports(priority,created_at)
  where status in ('pending','under_review');
create index if not exists content_reports_reporter_idx
  on kala_private.content_reports(reporter_id,created_at desc);
create index if not exists content_reports_reported_user_idx
  on kala_private.content_reports(reported_user_id,created_at desc);
create unique index if not exists content_reports_open_duplicate_idx
  on kala_private.content_reports(reporter_id,target_kind,target_id)
  where status in ('pending','under_review');

create table if not exists kala_private.content_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references kala_private.content_reports(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('submitted','action_taken','dismissed')),
  metadata jsonb not null default '{}'::jsonb
    check (pg_catalog.octet_length(metadata::text) <= 4000),
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists content_report_events_report_idx
  on kala_private.content_report_events(report_id,created_at);

-- Audit history is append-only for every application role and ordinary owner path.
create or replace function kala_private.reject_content_report_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception using errcode='55000',message='Content report audit events are append-only';
end;
$function$;
alter function kala_private.reject_content_report_event_mutation() owner to postgres;
revoke all on function kala_private.reject_content_report_event_mutation() from public,anon,authenticated;

drop trigger if exists content_report_events_append_only on kala_private.content_report_events;
create trigger content_report_events_append_only
before update or delete on kala_private.content_report_events
for each row execute function kala_private.reject_content_report_event_mutation();

create table if not exists kala_private.chat_restrictions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid not null references kala_private.content_reports(id) on delete restrict,
  created_by uuid not null references auth.users(id) on delete restrict,
  starts_at timestamptz not null default pg_catalog.now(),
  ends_at timestamptz not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  created_at timestamptz not null default pg_catalog.now(),
  constraint chat_restrictions_valid_period check (ends_at > starts_at)
);
create index if not exists chat_restrictions_user_period_idx
  on kala_private.chat_restrictions(user_id,ends_at desc);

alter table public.messages
  add column if not exists moderation_hidden_at timestamptz,
  add column if not exists moderation_hidden_reason text;

alter table kala_private.ad_reviewers enable row level security;
alter table kala_private.content_reports enable row level security;
alter table kala_private.content_report_events enable row level security;
alter table kala_private.chat_restrictions enable row level security;

revoke all on all tables in schema kala_private from public,anon,authenticated;
revoke all on table public.messages from anon,authenticated;
grant select on table public.messages to authenticated;
grant usage on schema kala_private to authenticated;

create or replace function kala_private.is_enabled_moderator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select auth.uid() is not null
    and auth.jwt() ->> 'is_anonymous' = 'false'
    and exists (
      select 1 from kala_private.ad_reviewers r
      where r.user_id=auth.uid() and r.is_enabled
        and r.role in ('reviewer','admin')
    );
$function$;
alter function kala_private.is_enabled_moderator() owner to postgres;
revoke all on function kala_private.is_enabled_moderator() from public,anon,authenticated;

create or replace function kala_private.submit_content_report(
  p_target_kind text,
  p_target_id uuid,
  p_reason_code text,
  p_details text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_reporter uuid := auth.uid();
  v_reported_user uuid;
  v_context jsonb;
  v_priority text := 'normal';
  v_existing uuid;
  v_report_id uuid;
  v_hour_count integer;
  v_day_count integer;
begin
  if v_reporter is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false' then
    raise exception using errcode='28000',message='A permanent signed-in account is required';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_reporter) then
    raise exception using errcode='28000',message='A complete account profile is required';
  end if;
  if p_target_kind is null or p_target_kind not in ('listing','message') or p_target_id is null then
    raise exception using errcode='22023',message='Invalid report target';
  end if;
  if p_reason_code is null or p_reason_code not in (
    'sexualized_listing','sexual_solicitation','fetish_or_sexualized_exchange',
    'unwanted_sexual_message','explicit_or_nudity','harassment_or_pressure',
    'threat_or_blackmail','minor_safety','spam_or_scam','other'
  ) then
    raise exception using errcode='22023',message='Invalid report reason';
  end if;
  if p_details is not null and char_length(btrim(p_details))>1000 then
    raise exception using errcode='22023',message='Report details are too long';
  end if;

  if p_target_kind='listing' then
    select l.owner_id,
      pg_catalog.jsonb_build_object(
        'listing_id',l.id,'title',l.title,'offered_item',l.offered_item,
        'description',l.description,'province',l.province_name,
        'city',l.city_name,'status',l.status
      )
    into v_reported_user,v_context
    from public.listings l
    where l.id=p_target_id and l.deleted_at is null
      and l.status in ('pending_review','active','paused');
    if not found then
      raise exception using errcode='P0002',message='Reportable listing was not found';
    end if;
  else
    select m.sender_id,
      pg_catalog.jsonb_build_object(
        'message_id',m.id,'conversation_id',m.conversation_id,
        'offer_id',c.offer_id,'sender_id',m.sender_id,'message_body',m.body,
        'message_created_at',m.created_at
      )
    into v_reported_user,v_context
    from public.messages m
    join public.conversations c on c.id=m.conversation_id
    where m.id=p_target_id
      and exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id=m.conversation_id
          and cm.user_id=v_reporter
      );
    if not found then
      raise exception using errcode='42501',message='Only a conversation participant can report a message';
    end if;
  end if;

  if v_reported_user=v_reporter then
    raise exception using errcode='22023',message='You cannot report your own content';
  end if;

  -- Repeated clicks on the same open report are idempotent and do not consume quota.
  select r.id into v_existing
  from kala_private.content_reports r
  where r.reporter_id=v_reporter and r.target_kind=p_target_kind
    and r.target_id=p_target_id and r.status in ('pending','under_review')
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_reporter::text,73)
  );

  -- Recheck after acquiring the per-reporter lock. Two concurrent retries can
  -- both miss the earlier fast-path lookup; only one should create/count a report.
  select r.id into v_existing
  from kala_private.content_reports r
  where r.reporter_id=v_reporter and r.target_kind=p_target_kind
    and r.target_id=p_target_id and r.status in ('pending','under_review')
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;

  select count(*) into v_hour_count
  from kala_private.content_reports r
  where r.reporter_id=v_reporter and r.created_at>pg_catalog.now()-interval '1 hour';
  select count(*) into v_day_count
  from kala_private.content_reports r
  where r.reporter_id=v_reporter and r.created_at>pg_catalog.now()-interval '24 hours';
  if v_hour_count>=5 or v_day_count>=15 then
    raise exception using errcode='P0001',message='Content report rate limit exceeded';
  end if;

  if p_reason_code in ('minor_safety','threat_or_blackmail') then
    v_priority := 'urgent';
  elsif p_reason_code in (
    'sexual_solicitation','fetish_or_sexualized_exchange',
    'unwanted_sexual_message','explicit_or_nudity','sexualized_listing'
  ) then
    v_priority := 'high';
  end if;

  insert into kala_private.content_reports(
    reporter_id,target_kind,target_id,reported_user_id,reason_code,
    details,context_snapshot,priority
  ) values (
    v_reporter,p_target_kind,p_target_id,v_reported_user,p_reason_code,
    nullif(btrim(p_details),''),coalesce(v_context,'{}'::jsonb),v_priority
  )
  on conflict (reporter_id,target_kind,target_id)
    where status in ('pending','under_review')
  do nothing
  returning id into v_report_id;

  if v_report_id is null then
    select r.id into v_report_id
    from kala_private.content_reports r
    where r.reporter_id=v_reporter and r.target_kind=p_target_kind
      and r.target_id=p_target_id and r.status in ('pending','under_review')
    limit 1;
    return v_report_id;
  end if;

  insert into kala_private.content_report_events(report_id,actor_user_id,event_type,metadata)
  values(v_report_id,v_reporter,'submitted',
    pg_catalog.jsonb_build_object('target_kind',p_target_kind,'reason_code',p_reason_code));

  return v_report_id;
end;
$function$;
alter function kala_private.submit_content_report(text,uuid,text,text) owner to postgres;
revoke all on function kala_private.submit_content_report(text,uuid,text,text) from public,anon,authenticated;
grant execute on function kala_private.submit_content_report(text,uuid,text,text) to authenticated;

create or replace function kala_private.list_my_content_reports()
returns table(
  report_id uuid,
  target_kind text,
  reason_code text,
  priority text,
  status text,
  created_at timestamptz,
  reviewed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select r.id,r.target_kind,r.reason_code,r.priority,r.status,r.created_at,r.reviewed_at
  from kala_private.content_reports r
  where r.reporter_id=auth.uid()
    and auth.jwt() ->> 'is_anonymous' = 'false'
  order by r.created_at desc
  limit 100;
$function$;
alter function kala_private.list_my_content_reports() owner to postgres;
revoke all on function kala_private.list_my_content_reports() from public,anon,authenticated;
grant execute on function kala_private.list_my_content_reports() to authenticated;

create or replace function kala_private.get_moderation_report_queue(p_limit integer default 50)
returns table(
  report_id uuid,
  reporter_id uuid,
  target_kind text,
  target_id uuid,
  reported_user_id uuid,
  reason_code text,
  details text,
  context_snapshot jsonb,
  priority text,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not kala_private.is_enabled_moderator() then
    raise exception using errcode='42501',message='Moderator access required';
  end if;
  return query
    select r.id,r.reporter_id,r.target_kind,r.target_id,r.reported_user_id,
      r.reason_code,r.details,r.context_snapshot,r.priority,r.status,r.created_at
    from kala_private.content_reports r
    where r.status in ('pending','under_review')
    order by case r.priority when 'urgent' then 0 when 'high' then 1 else 2 end,
      r.created_at asc
    limit greatest(1,least(coalesce(p_limit,50),100));
end;
$function$;
alter function kala_private.get_moderation_report_queue(integer) owner to postgres;
revoke all on function kala_private.get_moderation_report_queue(integer) from public,anon,authenticated;
grant execute on function kala_private.get_moderation_report_queue(integer) to authenticated;

create or replace function kala_private.resolve_content_report(
  p_report_id uuid,
  p_action text,
  p_note text default null,
  p_restriction_hours integer default 24
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_report kala_private.content_reports%rowtype;
  v_affected_rows integer;
begin
  if v_actor is null or auth.jwt() ->> 'is_anonymous' is distinct from 'false'
     or not kala_private.is_enabled_moderator() then
    raise exception using errcode='42501',message='Moderator access required';
  end if;
  -- Hold the reviewer row for the duration of a decision so a concurrent
  -- disable/revocation cannot race past the authorization check.
  perform 1
  from kala_private.ad_reviewers r
  where r.user_id=v_actor and r.is_enabled and r.role in ('reviewer','admin')
  for key share;
  if not found then
    raise exception using errcode='42501',message='Moderator access required';
  end if;
  if p_action is null or p_action not in ('dismiss','hide_listing','hide_message','restrict_chat') then
    raise exception using errcode='22023',message='Invalid moderation action';
  end if;
  if p_note is not null and char_length(btrim(p_note))>1000 then
    raise exception using errcode='22023',message='Resolution note is too long';
  end if;

  select r.* into v_report
  from kala_private.content_reports r
  where r.id=p_report_id
  for update;
  if not found or v_report.status not in ('pending','under_review') then
    raise exception using errcode='P0002',message='Open report was not found';
  end if;

  if p_action='hide_listing' then
    if v_report.target_kind<>'listing' then
      raise exception using errcode='22023',message='This action requires a listing report';
    end if;
    update public.listings
      set status='paused',updated_at=pg_catalog.now()
      where id=v_report.target_id and status='active' and deleted_at is null;
    get diagnostics v_affected_rows = row_count;
    if v_affected_rows=0 and not exists (
      select 1 from public.listings l
      where l.id=v_report.target_id and l.status='paused' and l.deleted_at is null
    ) then
      raise exception using errcode='P0002',message='Reported listing could not be hidden';
    end if;
  elsif p_action='hide_message' then
    if v_report.target_kind<>'message' then
      raise exception using errcode='22023',message='This action requires a message report';
    end if;
    update public.messages
      set body='[این پیام به دلیل بررسی گزارش پنهان شده است]',
          moderation_hidden_at=pg_catalog.now(),
          moderation_hidden_reason='content_report'
      where id=v_report.target_id and moderation_hidden_at is null;
    get diagnostics v_affected_rows = row_count;
    if v_affected_rows=0 and not exists (
      select 1 from public.messages m
      where m.id=v_report.target_id and m.moderation_hidden_at is not null
    ) then
      raise exception using errcode='P0002',message='Reported message could not be hidden';
    end if;
  elsif p_action='restrict_chat' then
    if v_report.target_kind<>'message'
       or v_report.reported_user_id is null
       or p_restriction_hours is null
       or p_restriction_hours not between 1 and 720 then
      raise exception using errcode='22023',message='Chat restriction must be between 1 and 720 hours';
    end if;
    insert into kala_private.chat_restrictions(
      user_id,report_id,created_by,ends_at,reason
    ) values (
      v_report.reported_user_id,v_report.id,v_actor,
      pg_catalog.now()+pg_catalog.make_interval(hours=>p_restriction_hours),
      coalesce(nullif(btrim(p_note),''),'Temporary chat restriction after moderation review')
    );
  end if;

  update kala_private.content_reports
  set status=case when p_action='dismiss' then 'dismissed' else 'action_taken' end,
      resolution_action=case when p_action='dismiss' then null else p_action end,
      resolution_note=nullif(btrim(p_note),''),
      reviewed_by=v_actor,reviewed_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=v_report.id;

  insert into kala_private.content_report_events(report_id,actor_user_id,event_type,metadata)
  values(v_report.id,v_actor,
    case when p_action='dismiss' then 'dismissed' else 'action_taken' end,
    pg_catalog.jsonb_build_object('action',p_action,'note',nullif(btrim(p_note),'')));

  return true;
end;
$function$;
alter function kala_private.resolve_content_report(uuid,text,text,integer) owner to postgres;
revoke all on function kala_private.resolve_content_report(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function kala_private.resolve_content_report(uuid,text,text,integer) to authenticated;

create or replace function public.submit_content_report(
  p_target_kind text,p_target_id uuid,p_reason_code text,p_details text default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.submit_content_report(p_target_kind,p_target_id,p_reason_code,p_details);
$function$;

create or replace function public.list_my_content_reports()
returns table(
  report_id uuid,target_kind text,reason_code text,priority text,
  status text,created_at timestamptz,reviewed_at timestamptz
)
language sql
security invoker
set search_path = ''
as $function$
  select * from kala_private.list_my_content_reports();
$function$;

create or replace function public.get_moderation_report_queue(p_limit integer default 50)
returns table(
  report_id uuid,reporter_id uuid,target_kind text,target_id uuid,
  reported_user_id uuid,reason_code text,details text,context_snapshot jsonb,
  priority text,status text,created_at timestamptz
)
language sql
security invoker
set search_path = ''
as $function$
  select * from kala_private.get_moderation_report_queue(p_limit);
$function$;

create or replace function public.resolve_content_report(
  p_report_id uuid,p_action text,p_note text default null,p_restriction_hours integer default 24
)
returns boolean
language sql
security invoker
set search_path = ''
as $function$
  select kala_private.resolve_content_report(p_report_id,p_action,p_note,p_restriction_hours);
$function$;

revoke all on function public.submit_content_report(text,uuid,text,text) from public,anon,authenticated;
revoke all on function public.list_my_content_reports() from public,anon,authenticated;
revoke all on function public.get_moderation_report_queue(integer) from public,anon,authenticated;
revoke all on function public.resolve_content_report(uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.submit_content_report(text,uuid,text,text) to authenticated;
grant execute on function public.list_my_content_reports() to authenticated;
grant execute on function public.get_moderation_report_queue(integer) to authenticated;
grant execute on function public.resolve_content_report(uuid,text,text,integer) to authenticated;

-- Enforce chat restrictions even if another trusted code path attempts to insert a message.
create or replace function kala_private.enforce_chat_restriction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if exists (
    select 1 from kala_private.chat_restrictions r
    where r.user_id=new.sender_id
      and r.starts_at<=pg_catalog.now()
      and r.ends_at>pg_catalog.now()
  ) then
    raise exception using errcode='P0001',message='Chat sending is temporarily restricted';
  end if;
  return new;
end;
$function$;
alter function kala_private.enforce_chat_restriction() owner to postgres;
revoke all on function kala_private.enforce_chat_restriction() from public,anon,authenticated;

drop trigger if exists enforce_chat_restriction_before_message on public.messages;
create trigger enforce_chat_restriction_before_message
before insert on public.messages
for each row execute function kala_private.enforce_chat_restriction();

commit;
