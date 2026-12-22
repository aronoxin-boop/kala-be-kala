-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Requires public.ad_media and a PRIVATE Storage bucket named 'ad-media'.
-- Create/configure the bucket through Supabase Storage API or Dashboard only:
--   public=false; max file size=52428800; MIME allowlist:
--   image/jpeg,image/png,image/webp,video/mp4,video/webm
-- Never INSERT/UPDATE storage.buckets or storage.objects with SQL.
--
-- Object path: <auth-user-uuid>/<ad-bigint-id>/<random-file-uuid>.<extension>
-- No public SELECT policy is created. Active media is delivered only through
-- short-lived signed URLs created by a trusted server-side function.
-- No UPDATE policy is created: overwrite/upsert and move are intentionally denied.
-- The metadata table enforces at most 8 linked media records per ad. Upload
-- orchestration must clean up unlinked objects; do not treat browser MIME as proof.

begin;

do $$
declare
  v_bucket record;
begin
  if to_regclass('public.ad_media') is null then
    raise exception 'public.ad_media is required before Storage policies';
  end if;
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception 'Supabase Storage tables are unavailable';
  end if;

  select name, public, file_size_limit, allowed_mime_types
    into v_bucket
  from storage.buckets
  where name = 'ad-media';

  if not found then
    raise exception 'Private Storage bucket ad-media must be created through the Storage API first';
  end if;
  if v_bucket.public is distinct from false
     or v_bucket.file_size_limit is distinct from 52428800
     or coalesce(v_bucket.allowed_mime_types, array[]::text[])
          @> array['image/jpeg','image/png','image/webp','video/mp4','video/webm']::text[] is false
     or array['image/jpeg','image/png','image/webp','video/mp4','video/webm']::text[]
          @> coalesce(v_bucket.allowed_mime_types, array[]::text[]) is false then
    raise exception 'Bucket ad-media configuration does not match the required private/size/MIME settings';
  end if;

  if exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass
      and polname in (
        'ad_media_storage_owner_upload',
        'ad_media_storage_public_read_published',
        'ad_media_storage_owner_read',
        'ad_media_storage_owner_delete_draft'
      )
  ) then
    raise exception 'One or more ad-media Storage policies already exist; inspect before proceeding';
  end if;
end
$$;

-- The Storage DELETE policy must know whether a path is already linked to
-- private metadata, but clients must not receive SELECT on ad_media.storage_path.
-- This narrow SECURITY DEFINER predicate returns only whether the caller's own
-- draft media path is finalized. It is kept in the non-exposed kala_private schema.
create or replace function kala_private.is_own_finalized_media_path(
  p_storage_path text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $predicate$
  select exists (
    select 1
    from public.ad_media m
    join public.ads a on a.id = m.ad_id
    where m.storage_path = p_storage_path
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
$predicate$;

revoke all on function kala_private.is_own_finalized_media_path(text)
  from public, anon;
grant usage on schema kala_private to authenticated;
grant execute on function kala_private.is_own_finalized_media_path(text)
  to authenticated;

create policy ad_media_storage_owner_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ad-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and exists (
    select 1
    from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
);

-- There is deliberately NO anon/public SELECT policy. Even active media
-- remains private in Storage and is served via short-lived signed URLs from
-- a trusted Edge Function after checking active status and metadata.

-- Owners may inspect their own files while the parent ad exists, regardless
-- of publication status. The folder UUID must match the authenticated user.
create policy ad_media_storage_owner_read
on storage.objects for select to authenticated
using (
  bucket_id = 'ad-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1
    from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
  )
);

-- Deletion is allowed only while the parent ad is still a draft.
create policy ad_media_storage_owner_delete_draft
on storage.objects for delete to authenticated
using (
  bucket_id = 'ad-media'
  and coalesce(pg_catalog.array_length(storage.foldername(name), 1), 0) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1
    from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
  -- Once finalized, deletion must go through the trusted delete workflow so
  -- metadata and Storage cannot silently drift apart.
  and not exists (
    select 1 where kala_private.is_own_finalized_media_path(name)
  )
);

commit;

-- ISOLATED TESTS REQUIRED:
-- anon upload denied; A can upload only to A's own draft ad path.
-- A cannot upload into B's folder, another ad's folder, or an active ad.
-- B cannot read/delete A's draft object; anon cannot read draft objects.
-- After trusted moderation activates an ad and matching ad_media metadata
-- exists, the trusted media-signing function may issue a short-lived signed
-- URL. Direct anon download and listing remain denied. Verify both separately.
-- Overwrite/upsert and move are denied because no UPDATE policy exists.
