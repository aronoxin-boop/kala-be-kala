-- DRAFT ONLY — NOT EXECUTED against Supabase.
-- Project: kala-be-kala
-- Snapshot basis: read-only catalog inspection and transaction-rolled-back probes on 2026-12-22.
--
-- Scope: only default privileges for future objects created by postgres in public.
-- Does not change existing tables, sequences, functions, RLS, policies, rows,
-- Storage, Auth, schema grants, or Supabase-managed roles.
--
-- Confirmed with a transaction probe that created NEW objects AFTER applying
-- these default-ACL statements, then rolled everything back:
--   * New public tables: anon/authenticated/service_role lose TRUNCATE,
--     REFERENCES, TRIGGER, MAINTAIN; CRUD is not granted by the observed
--     postgres/public schema defaults.
--   * New public sequences: anon/authenticated/service_role lose UPDATE.
--     USAGE/SELECT are not granted by the observed postgres/public defaults.
--   * IMPORTANT: schema-specific ALTER DEFAULT PRIVILEGES ... REVOKE EXECUTE
--     FROM PUBLIC did NOT remove EXECUTE inherited from PostgreSQL's global
--     default function grant. Probe returned EXECUTE=true for anon and
--     authenticated on a newly created public function.
--
-- Official API security guidance:
-- https://supabase.com/docs/guides/api/securing-your-api
--
-- SAFE NARROW-SCOPE DRAFT:
-- Apply only table and sequence restrictions below after review.
-- For each function created in public, explicitly REVOKE EXECUTE FROM PUBLIC
-- in the same migration immediately after CREATE FUNCTION, then grant EXECUTE
-- only to the intended role(s).
--
-- OPTIONAL BROADER CONTROL — NOT INCLUDED IN COMMIT:
-- PostgreSQL requires changing the GLOBAL default ACL for role postgres to
-- remove the built-in PUBLIC EXECUTE default from every future function
-- created by postgres, regardless of schema:
--
--   ALTER DEFAULT PRIVILEGES FOR ROLE postgres
--     REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--
-- This affects future postgres-owned functions in ALL schemas, not only public.
-- Do not run unless all schemas and their function consumers have been audited,
-- and any required execution grants are explicitly restored. This is a separate
-- decision and should not be bundled with the narrow public-schema hardening.
--
-- The managed supabase_admin defaults are intentionally untouched.

begin;

alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain
  on tables from anon, authenticated, service_role;

alter default privileges for role postgres in schema public
  revoke update
  on sequences from anon, authenticated, service_role;

commit;

-- VERIFICATION:
-- Create disposable table and sequence AFTER applying the statements above
-- inside a transaction, check has_table_privilege/has_sequence_privilege for
-- anon, authenticated, service_role, then ROLLBACK.
-- Expected for new public objects: no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN
-- on tables and no UPDATE on sequences for API roles.
--
-- Function verification is intentionally separate:
-- A schema-specific default revoke from PUBLIC was experimentally ineffective.
-- Verify explicit REVOKE EXECUTE FROM PUBLIC on each newly created public
-- function, or separately approve and test the broader global default change.
--
-- ROLLBACK (only if this exact narrow draft was applied):
-- begin;
-- alter default privileges for role postgres in schema public
--   grant truncate, references, trigger, maintain
--   on tables to anon, authenticated, service_role;
-- alter default privileges for role postgres in schema public
--   grant update on sequences to anon, authenticated, service_role;
-- commit;
