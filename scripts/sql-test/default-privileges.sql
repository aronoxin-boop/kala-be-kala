\set ON_ERROR_STOP on

-- Run only after 20261222000200_harden_postgres_public_default_privileges.sql.
-- Objects are created by postgres, matching the ALTER DEFAULT PRIVILEGES owner.
CREATE TABLE public.default_acl_probe_table (id bigint);
CREATE SEQUENCE public.default_acl_probe_sequence;

DO $$
DECLARE
  v_role text;
  v_priv text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
      IF has_table_privilege(v_role, 'public.default_acl_probe_table', v_priv) THEN
        RAISE EXCEPTION 'Role % unexpectedly has % on a newly created public table', v_role, v_priv;
      END IF;
    END LOOP;

    IF has_sequence_privilege(v_role, 'public.default_acl_probe_sequence', 'UPDATE') THEN
      RAISE EXCEPTION 'Role % unexpectedly has UPDATE on a newly created public sequence', v_role;
    END IF;
  END LOOP;
END
$$;

DROP TABLE public.default_acl_probe_table;
DROP SEQUENCE public.default_acl_probe_sequence;

SELECT 'Future public table and sequence default ACL restrictions passed.' AS result;
