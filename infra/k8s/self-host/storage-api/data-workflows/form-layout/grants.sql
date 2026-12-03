-- Room service grants for Form drafts. DSS uses route-all's broad public grants.
-- Apply as the MacroDB owner after web/documents-grants.sql:
--   psql -X -v documents_role=<workspace-documents login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The room service reads the binding and uses the canonical Form access
-- lookup. It needs an UPDATE column on collab_surfaces only for FOR SHARE;
-- the base room grants already provide that on forms.
GRANT SELECT (id, audience, trashed_at, layout_draft_enabled) ON forms TO :"documents_role";
GRANT SELECT (id, parent_entity_type, parent_entity_id, state, deleted_at),
      UPDATE (updated_at) ON collab_surfaces TO :"documents_role";
GRANT SELECT,
      INSERT (surface_id, snapshot, peer_authors),
      UPDATE (snapshot, revision, peer_authors)
    ON workspace_sync.form_rooms TO :"documents_role";
COMMIT;
