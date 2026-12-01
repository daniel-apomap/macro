-- Apply as the MacroDB owner after the base Tasks/Projects and documents
-- grants: psql -X -v storage_role=<DSS> -v documents_role=<rooms> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- DSS reserves, marks ready and retires the canonical initiative binding.
-- It never gets a room table grant.
GRANT SELECT (id, parent_entity_type, parent_entity_id, state, created_at, updated_at, deleted_at),
      INSERT (id, parent_entity_type, parent_entity_id, state, created_at, updated_at),
      UPDATE (state, updated_at, deleted_at)
    ON collab_surfaces TO :"storage_role";

-- The room role reads the binding and takes FOR SHARE on it so retirement
-- cannot race a room write. The base room grants already cover initiative ACLs.
GRANT SELECT (id, parent_entity_type, parent_entity_id, state, deleted_at),
      UPDATE (updated_at) ON collab_surfaces TO :"documents_role";
GRANT SELECT (surface_id, revision, snapshot, peer_authors),
      INSERT (surface_id, snapshot, peer_authors),
      UPDATE (revision, snapshot, peer_authors)
    ON workspace_sync.initiative_description_rooms TO :"documents_role";
COMMIT;
