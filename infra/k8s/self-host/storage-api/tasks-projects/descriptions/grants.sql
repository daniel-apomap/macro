-- Room service grants for project descriptions. DSS uses route-all's broad
-- public grants and never gets a room table grant. Apply as the MacroDB owner
-- after web/documents-grants.sql:
--   psql -X -v documents_role=<workspace-documents login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The room role reads the binding and takes FOR SHARE on it so retirement
-- cannot race a room write. The base room grants already cover initiative ACLs.
GRANT SELECT (id, parent_entity_type, parent_entity_id, state, deleted_at),
      UPDATE (updated_at) ON collab_surfaces TO :"documents_role";
GRANT SELECT (surface_id, revision, snapshot, peer_authors),
      INSERT (surface_id, snapshot, peer_authors),
      UPDATE (revision, snapshot, peer_authors)
    ON workspace_sync.initiative_description_rooms TO :"documents_role";
COMMIT;
