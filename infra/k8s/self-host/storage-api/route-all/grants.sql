-- Repeatable route-all grants. Preserve existing application object ACLs,
-- but stop granting every subsequent migration's tables and sequences.
-- A new installation must first provision the login's initial object grants;
-- see README.md. Never use a blanket regrant on upgrades.
--
-- Run as the role that owns the MacroDB tables and runs migrations:
--   psql "$OWNER_URL" -v storage_role=pilot_storage -v owner_role=<owner> \
--     -f infra/k8s/self-host/storage-api/route-all/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_role :storage_role
\ir ../../upgrade/revoke-public-defaults.sql
GRANT CONNECT, TEMPORARY ON DATABASE :"DBNAME" TO :"storage_role";
GRANT USAGE ON SCHEMA public TO :"storage_role";

COMMIT;
