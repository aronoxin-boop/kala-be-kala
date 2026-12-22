# Live ACL audit — 2026-12-22

> Read-only audit of the connected Supabase project `kala-be-kala`.
> No production database, Auth, Storage, or deployment settings were changed.
> Repository branch: `architecture/blueprint-v1`.

## Observed effective privileges

The following read-only query was run against the live database:

```sql
select
  has_column_privilege('anon','public.ads','status','UPDATE') as anon_can_update_status,
  has_column_privilege('authenticated','public.ads','status','UPDATE') as authenticated_can_update_status,
  has_column_privilege('authenticated','public.ads','owner_id','UPDATE') as authenticated_can_change_owner,
  has_column_privilege('anon','public.ads','owner_id','SELECT') as anon_can_read_owner_id,
  has_table_privilege('anon','public.ad_contacts','SELECT') as anon_can_read_contacts;
```

Observed result:

| Check | Result |
|---|---:|
| anon has column UPDATE on `ads.status` | true |
| authenticated has column UPDATE on `ads.status` | true |
| authenticated has column UPDATE on `ads.owner_id` | true |
| anon has column SELECT on `ads.owner_id` | true |
| anon has table SELECT on `ad_contacts` | false |

## Interpretation

- The excessive column ACLs are real and must be removed.
- The current `ads_owner_can_update` policy is owner-scoped but does not restrict status transitions. Because authenticated currently has UPDATE on `status`, an owner can set their own ad to `active` without a trusted moderation transition. This is a publication-control vulnerability.
- The owner policy's WITH CHECK still requires `owner_id = auth.uid()`; the column grant alone does not permit transferring a row to another user.
- Anonymous UPDATE is not currently backed by an anon UPDATE RLS policy, so the ACL alone does not establish that anonymous row updates succeed. It is still an unnecessary privilege and must be revoked.
- Anonymous SELECT of `owner_id` exposes internal user UUIDs on active ads. The revised grants keep this column available only to authenticated clients.
- Anonymous access to `ad_contacts` was not observed.

## Remediation prepared (draft only)

The following branch files now revoke both table-level and column-level grants before re-issuing the minimum intended privileges:

- `supabase/drafts/20261222000100_harden_existing_table_grants.sql`
- `supabase/drafts/20261222000400_harden_ads_and_add_ad_media.sql`

The 004 draft keeps `status` available for INSERT only so the RLS insert policy can enforce `status = 'draft'`; it deliberately grants no client UPDATE on `status` or `owner_id`. Owner deletion is still governed by the existing delete policy and must be reviewed with the media-cleanup/archive flow before production use.

PostgreSQL documents that table-level and column-level privileges are separate, and that column-level privileges must be explicitly revoked. See:
- https://www.postgresql.org/docs/17/sql-revoke.html
- https://www.postgresql.org/docs/17/ddl-priv.html

## Verification status

- SQL draft compilation and isolated two-user RLS tests passed after the column ACL changes.
- A later CI update adds compilation of the baseline ACL draft before the main ads/media draft.
- Production ACLs remain unchanged until the owner explicitly approves a production migration after reviewing backup, rollback, and deployment sequencing.
