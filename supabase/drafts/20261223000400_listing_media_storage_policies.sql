-- DRAFT ONLY — not applied to the connected Supabase project.
-- Private Storage access for UUID listing media.
-- The bucket must be created/configured through Supabase Storage API before applying.

begin;

do $$
declare
  v_bucket record;
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception 'Supabase Storage tables are unavailable';
  end if;
  select name, public, file_size_limit, allowed_mime_types
    into v_bucket
  from storage.buckets where name = 'listing-media';
  if not found then
    raise exception 'Private Storage bucket listing-media must be created through the Storage API first';
  end if;
  if v_bucket.public is distinct from false
     or v_bucket.file_size_limit is distinct from 52428800
     or coalesce(v_bucket.allowed_mime_types, array[]::text[])
        @> array['image/jpeg','image/png','image/webp','video/mp4','video/webm']::text[] is false
     or array['image/jpeg','image/png','image/webp','video/mp4','video/webm']::text[]
        @> coalesce(v_bucket.allowed_mime_types, array[]::text[]) is false then
    raise exception 'listing-media bucket must be private with the exact size and MIME allowlist';
  end if;
end
$$;

do $$
begin
  if exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass
      and polname in (
        'listing_media_owner_upload',
        'listing_media_owner_read'
      )
  ) then
    raise exception 'Listing media Storage policies already exist; inspect before proceeding';
  end if;
end
$$;


-- Storage uploads must be backed by a live, owner-bound reservation.
-- The SECURITY DEFINER helper is deliberately narrow: it returns only a
-- boolean, pins an empty search_path, and never exposes reservation rows.
create or replace function public.can_upload_listing_media(p_storage_path text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_parts text[];
begin
  if v_user_id is null
     or auth.jwt() ->> 'is_anonymous' is distinct from 'false'
     or p_storage_path is null then
    return false;
  end if;

  v_parts := pg_catalog.string_to_array(p_storage_path, '/');
  if pg_catalog.array_length(v_parts, 1) is distinct from 3
     or v_parts[1] <> v_user_id::text
     or v_parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}  bucket_id = 'listing-media'
  and owner_id = (select auth.uid()::text)
  and (select auth.jwt() ->> 'is_anonymous') = 'false'
  and public.can_upload_listing_media(name)
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
      and l.status = 'draft'
      and l.deleted_at is null
  )
);

-- No anon/public SELECT policy. Even published media remains in private
-- Storage and is delivered through short-lived URLs from a trusted function.
create policy listing_media_owner_read
on storage.objects for select to authenticated
using (
  bucket_id = 'listing-media'
  and (select auth.jwt() ->> 'is_anonymous') = 'false'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
  )
);

-- Deliberately no client UPDATE or DELETE policy: overwrite and removal
-- must go through the reservation/finalization and trusted deletion workflows.

commit;

     or v_parts[3] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)  bucket_id = 'listing-media'
  and owner_id = (select auth.uid()::text)
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
      and l.status = 'draft'
      and l.deleted_at is null
  )
);

-- No anon/public SELECT policy. Even published media remains in private
-- Storage and is delivered through short-lived URLs from a trusted function.
create policy listing_media_owner_read
on storage.objects for select to authenticated
using (
  bucket_id = 'listing-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
  )
);

-- Deliberately no client UPDATE or DELETE policy: overwrite and removal
-- must go through the reservation/finalization and trusted deletion workflows.

commit;
 then
    return false;
  end if;

  return exists (
    select 1
    from kala_private.listing_media_upload_reservations r
    join public.listings l on l.id = r.listing_id
    where r.owner_id = v_user_id
      and r.listing_id = v_parts[2]::uuid
      and r.storage_path = p_storage_path
      and r.state = 'reserved'
      and r.expires_at > pg_catalog.clock_timestamp()
      and l.owner_id = v_user_id
      and l.status = 'draft'
      and l.deleted_at is null
  );
end
$function$;

revoke all on function public.can_upload_listing_media(text)
  from public, anon, authenticated;
grant execute on function public.can_upload_listing_media(text) to authenticated;

create policy listing_media_owner_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'listing-media'
  and owner_id = (select auth.uid()::text)
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
      and l.status = 'draft'
      and l.deleted_at is null
  )
);

-- No anon/public SELECT policy. Even published media remains in private
-- Storage and is delivered through short-lived URLs from a trusted function.
create policy listing_media_owner_read
on storage.objects for select to authenticated
using (
  bucket_id = 'listing-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.listings l
    where l.id = case
      when (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      then ((storage.foldername(name))[2])::uuid
      else null
    end
      and l.owner_id = (select auth.uid())
  )
);

-- Deliberately no client UPDATE or DELETE policy: overwrite and removal
-- must go through the reservation/finalization and trusted deletion workflows.

commit;
