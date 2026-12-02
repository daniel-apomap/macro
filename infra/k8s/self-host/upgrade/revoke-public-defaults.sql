-- Include inside a transaction with service_role and owner_role set.
-- This does not revoke existing application grants. In particular, changing
-- default ACLs after a migration cannot undo grants that it already inherited.
SELECT CURRENT_USER = :'owner_role' AS migration_owner
\gset
\if :migration_owner
\else
    \echo 'Connect as the role that creates the migration objects.'
    SELECT 1 / 0;
\endif

SELECT oid AS service_oid FROM pg_roles WHERE rolname = :'service_role'
\gset

SELECT EXISTS (
    SELECT 1
    FROM pg_roles r
    WHERE r.oid = :service_oid::oid
      AND r.rolcanlogin
      AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication)
      AND r.rolname <> CURRENT_USER
      AND r.oid <> (SELECT datdba FROM pg_database WHERE datname = current_database())
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
      AND NOT EXISTS (
          SELECT 1 FROM pg_class c
          WHERE c.relnamespace = 'public'::regnamespace AND c.relowner = r.oid
      )
      AND NOT has_schema_privilege(r.oid, 'public', 'CREATE')
) AS dedicated_login
\gset
\if :dedicated_login
\else
    \echo 'Expected a dedicated runtime login without ownership, role memberships or public CREATE.'
    SELECT 1 / 0;
\endif

ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    REVOKE ALL PRIVILEGES ON TABLES FROM :"service_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    REVOKE ALL PRIVILEGES ON SEQUENCES FROM :"service_role";

-- A per-schema revoke cannot cancel a global default or one set by another
-- owner. Stop instead of silently reporting that those defaults were removed.
SELECT NOT EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclnamespace IN (0, 'public'::regnamespace)
      AND d.defaclobjtype IN ('r', 'S')
      AND a.grantee IN (0, :service_oid::oid)
) AS defaults_closed
\gset
\if :defaults_closed
\else
    \echo 'Unexpected global, public or other-owner default ACL for this login. Review pg_default_acl before migrating.'
    SELECT 1 / 0;
\endif

-- Only the migration owner needs the SQLx ledger, even on an installation
-- that previously granted DML to every public table.
SELECT format('REVOKE ALL PRIVILEGES ON TABLE public._sqlx_migrations FROM %I', :'service_role')
WHERE to_regclass('public._sqlx_migrations') IS NOT NULL
\gexec

SELECT NOT EXISTS (
    SELECT 1
    FROM pg_class c
    WHERE c.oid = to_regclass('public._sqlx_migrations')
      AND (
          has_any_column_privilege(:service_oid::oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES') OR
          has_table_privilege(:service_oid::oid, c.oid, 'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
      )
) AS ledger_closed
\gset
\if :ledger_closed
\else
    \echo 'Runtime access to the migration ledger remains. Review its owner, table and column ACLs.'
    SELECT 1 / 0;
\endif
