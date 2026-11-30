-- Apply as the MacroDB owner after the base storage and room grants, passing
-- -v storage_role=<DSS login> -v documents_role=<workspace-documents login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- DSS keeps the canonical binding and validated respondent projection. Its
-- existing projection replaces sections; the FK removes their questions.
GRANT UPDATE (layout_draft_enabled, layout_revision) ON forms TO :"storage_role";
GRANT DELETE ON form_sections TO :"storage_role";
GRANT SELECT (id, parent_entity_type, parent_entity_id, state, created_at, updated_at, deleted_at),
      INSERT (id, parent_entity_type, parent_entity_id, state, created_at, updated_at),
      UPDATE (state, updated_at)
    ON collab_surfaces TO :"storage_role";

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
