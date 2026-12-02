-- One-time setup for a NEW DSS route-all or agent harness login on an
-- already migrated, qualified MacroDB. Do not use this as an upgrade grant.
-- Run as the migration owner with -v service_role=<new login> -v owner_role=<owner>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\ir revoke-public-defaults.sql

SELECT NOT EXISTS (
    SELECT 1
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND (
          EXISTS (SELECT 1 FROM aclexplode(c.relacl) WHERE grantee = :service_oid::oid) OR
          EXISTS (
              SELECT 1
              FROM pg_attribute att
              CROSS JOIN LATERAL aclexplode(att.attacl) a
              WHERE att.attrelid = c.oid AND a.grantee = :service_oid::oid
          )
      )
) AS new_login
\gset
\if :new_login
\else
    \echo 'This login already has public object grants. Grant newly required objects by name instead.'
    SELECT 1 / 0;
\endif

-- Keep the existing compatibility surface for the selected schema. Do not
-- grant the migration ledger, extension objects, or objects of other owners.
SELECT format(
    'GRANT %s ON %s %I.%I TO %I',
    CASE WHEN c.relkind = 'S' THEN 'USAGE, SELECT, UPDATE' ELSE 'SELECT, INSERT, UPDATE, DELETE' END,
    CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
    'public', c.relname, :'service_role'
)
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = CURRENT_USER)
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
  AND c.relname <> '_sqlx_migrations'
  AND NOT EXISTS (
      SELECT 1
      FROM pg_depend d
      WHERE d.classid = 'pg_class'::regclass
        AND d.refclassid = 'pg_extension'::regclass
        AND d.objid = c.oid AND d.deptype = 'e'
  )
ORDER BY c.relname
\gexec

COMMIT;
