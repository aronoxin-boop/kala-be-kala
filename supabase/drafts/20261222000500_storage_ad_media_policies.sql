-- DRAFT ONLY — NOT EXECUTED on the live Supabase project.
-- Requires public.ad_media and a PRIVATE Storage bucket named 'ad-media'.
-- Create/configure the bucket through Supabase Storage API or Dashboard only:
--   public=false; max file size=52428800; MIME allowlist:
--   image/jpeg,image/png,image/webp,video/mp4,video/webm
-- Never INSERT/UPDATE storage.buckets or storage.objects with SQL.
--
-- Object path: <auth-user-uuid>/<ad-bigint-id>/<random-file-uuid>.<extension>
-- No UPDATE policy is created: overwrite/upsert and move are intentionally denied.

begin;

do $$
begin
  if to_regclass('public.ad_media') is null then
    raise exception 'public.ad_media is required before Storage policies';
  end if;
  if to_regclass('storage.objects') is null then
    raise exception 'storage.objects is unavailable';
  end if;
end
$$;

create policy ad_media_storage_owner_upload
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ad-media'
  and pg_catalog.array_length(storage.foldername(name), 1) = 2
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
  and storage.filename(name) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$'
  and exists (
    select 1 from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
);

-- Public policy deliberately references only columns granted to anon.
create policy ad_media_storage_public_read_published
on storage.objects for select to anon, authenticated
using (
  bucket_id = 'ad-media'
  and exists (
    select 1
    from public.ad_media m
    join public.ads a on a.id = m.ad_id
    where m.storage_path = name
      and a.status = 'active'
  )
);

-- Separate owner policy can safely inspect owner_id because only authenticated
-- callers receive SELECT(owner_id) on public.ads.
create policy ad_media_storage_owner_read
on storage.objects for select to authenticated
using (
  bucket_id = 'ad-media'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*

create policy ad_media_storage_owner_delete_draft
on storage.objects for delete to authenticated
using (
  bucket_id = 'ad-media'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
);

commit;

-- ISOLATED TESTS REQUIRED:
-- anon upload denied; A can upload only to A's own draft ad path.
-- A cannot upload into B's folder, another ad's folder, or an active ad.
-- B cannot read/delete A's draft object.
-- anon and B cannot read draft objects.
-- after trusted moderation sets status=active and metadata exists, anon can
-- download the corresponding file. Verify list behavior separately because
-- SELECT governs both listing and downloads.
-- overwrite/upsert and move are denied because no UPDATE policy exists.

      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
  )
);

create policy ad_media_storage_owner_delete_draft
on storage.objects for delete to authenticated
using (
  bucket_id = 'ad-media'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and exists (
    select 1 from public.ads a
    where a.id = case
      when (storage.foldername(name))[2] ~ '^[1-9][0-9]*$'
      then ((storage.foldername(name))[2])::bigint
      else null
    end
      and a.owner_id = (select auth.uid())
      and a.status = 'draft'
  )
);

commit;

-- ISOLATED TESTS REQUIRED:
-- anon upload denied; A can upload only to A's own draft ad path.
-- A cannot upload into B's folder, another ad's folder, or an active ad.
-- B cannot read/delete A's draft object.
-- anon and B cannot read draft objects.
-- after trusted moderation sets status=active and metadata exists, anon can
-- download the corresponding file. Verify list behavior separately because
-- SELECT governs both listing and downloads.
-- overwrite/upsert and move are denied because no UPDATE policy exists.
