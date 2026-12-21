-- DRAFT ONLY — NOT EXECUTED against Supabase.
-- Project: kala-be-kala
-- Snapshot basis: read-only catalog inspection and rolled-back probe on 2026-12-22.
--
-- Confirmed execution context: current_user = postgres.
-- Current public application tables (ads, ad_contacts) are owned by postgres.
-- This draft narrows only DEFAULT privileges for future objects created by postgres
-- in schema public. It does not modify existing tables, RLS, policies, rows,
-- Storage, Auth, schema privileges, or Supabase-managed roles.
--
-- Observed postgres/public defaults:
--   TABLES: anon/authenticated/service_role receive TRUNCATE, REFERENCES,
--           TRIGGER and MAINTAIN (no CRUD privileges in the schema-specific ACL).
--   SEQUENCES: anon/authenticated/service_role receive UPDATE.
--   FUNCTIONS: schema-specific ACL shows only owner, BUT a rolled-back probe
--              confirmed anon and authenticated still inherit EXECUTE via the
--              global PostgreSQL default grant to PUBLIC. This must be revoked
--              explicitly for future functions created by postgres in public.
-- Observed supabase_admin/public defaults are broader, but supabase_admin is a
-- Supabase-managed superuser and owns none of the current application tables.
-- Do NOT change those managed-role defaults as part of this draft.
--
-- Official guidance: https://supabase.com/docs/guides/api/securing-your-api
-- A temporary table, sequence and function were created and inspected in a
-- transaction, then ROLLBACK was issued. The probe confirmed:
--   * anon/authenticated: no CRUD on a newly-created table, but TRUNCATE,
--     REFERENCES and TRIGGER were inherited from defaults.
--   * anon/authenticated: UPDATE on a newly-created sequence, but no USAGE/SELECT.
--   * anon/authenticated: EXECUTE on a newly-created function via PUBLIC.
-- No probe objects were retained.

begin;

alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain
  on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke update
  on sequences from anon, authenticated, service_role;

-- PostgreSQL grants EXECUTE on new functions to PUBLIC by default.
-- Revoke the inherited public grant for functions created by postgres in public.
alter default privileges for role postgres in schema public
  revoke execute on functions from PUBLIC;

-- Explicit role revokes are included as defense-in-depth and make intent clear.
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated, service_role;

commit;

-- VERIFICATION (run after deployment):
-- 1) Inspect the postgres/public defaults:
-- select
--   d.defaclobjtype,
--   coalesce(r.rolname, 'PUBLIC') as grantee,
--   x.privilege_type,
--   x.is_grantable
-- from pg_default_acl d
-- cross join lateral aclexplode(d.defaclacl) x
-- left join pg_roles r on r.oid = x.grantee
-- join pg_namespace n on n.oid = d.defaclnamespace
-- where pg_get_userbyid(d.defaclrole) = 'postgres'
--   and n.nspname = 'public'
-- order by d.defaclobjtype, grantee, x.privilege_type;
--
-- Expected: no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN grants to anon,
-- authenticated or service_role for tables; no UPDATE grants to those roles
-- for sequences; no EXECUTE grant to PUBLIC or API roles for functions.
-- Owner privileges for postgres remain.
--
-- 2) In a controlled transaction, create disposable table, sequence and function
-- as postgres; inspect has_table_privilege, has_sequence_privilege and
-- has_function_privilege for anon/authenticated/service_role, then ROLLBACK.
-- Confirm all required application grants are added explicitly per object.
--
-- ROLLBACK (only if this exact draft was applied and rollback is required):
-- begin;
-- alter default privileges for role postgres in schema public
--   grant truncate, references, trigger, maintain
--   on tables to anon, authenticated, service_role;
-- alter default privileges for role postgres in schema public
--   grant update
--   on sequences to anon, authenticated, service_role;
-- alter default privileges for role postgres in schema public
--   grant execute on functions to PUBLIC;
-- commit;
