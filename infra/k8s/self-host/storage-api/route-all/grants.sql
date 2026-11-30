-- Give the upstream storage service's login the data access upstream's own
-- service account has: read and write MacroDB's application tables in
-- `public`. It gets no DDL, no ownership, no TRUNCATE and nothing in the
-- fork's private schemas (`workspace_auth`, `workspace_sync`), whose narrow
-- grants stay as they are. The Better Auth database is separate.
--
-- Run as the role that owns the MacroDB tables and runs migrations:
--   psql "$OWNER_URL" -v storage_role=pilot_storage -v owner_role=<owner> \
--     -f infra/k8s/self-host/storage-api/route-all/grants.sql
\set ON_ERROR_STOP on

BEGIN;

GRANT USAGE ON SCHEMA public TO :"storage_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"storage_role";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"storage_role";

-- Tables and sequences that later migrations create get the same access.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"storage_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO :"storage_role";

COMMIT;
