-- Optional document sharing with the private Channels profile. Apply after
-- the base, editor and channel writer grants as the MacroDB owner:
-- psql -X -v storage_role=<same dedicated DSS login> -f channel-sharing-grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Upstream Share and message forwarding maintain both the document's channel
-- roster and its effective channel grants. The checked DSS handler keeps
-- ownership and access checks; PostgreSQL DELETE is a table-level privilege.
-- The native editor role already permits deleting effective grants.
GRANT INSERT (share_permission_id, channel_id, access_level),
      UPDATE (access_level), DELETE ON "ChannelSharePermission" TO :"storage_role";
COMMIT;
