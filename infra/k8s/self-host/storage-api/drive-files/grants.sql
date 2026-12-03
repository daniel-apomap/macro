-- DSS grants on the private room schema for Drive files; route-all's
-- bootstrap covers the public tables. Run as the MacroDB owner:
--   psql -X -v storage_role=<DSS login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The private native share projection runs as the grant writer. It probes
-- room identity before it skips binary files. Keep the existing notification
-- projection for native documents without giving DSS access to room content.
GRANT USAGE ON SCHEMA workspace_sync TO :"storage_role";
GRANT SELECT (document_id) ON workspace_sync.rooms TO :"storage_role";
GRANT SELECT (user_id, document_id), INSERT (user_id, document_id, event_id), DELETE
    ON workspace_sync.share_notifications TO :"storage_role";
COMMIT;
