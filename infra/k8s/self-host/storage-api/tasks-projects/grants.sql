-- Apply as the MacroDB owner after runtime/grants.sql and sync/grants.sql.
-- psql -X -v storage_role=<the dedicated workspace-storage login> -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- A Tasks project is an initiative, not a Drive folder. The service also
-- deletes an initiative to compensate a failed initial property write.
GRANT SELECT (name, appearance, created_at, updated_at),
      INSERT (id, name, owner_user_id, share_permission_id),
      UPDATE (name, updated_at, appearance), DELETE ON initiative TO :"storage_role";
GRANT SELECT (initiative_id, user_id), INSERT (initiative_id, user_id), DELETE
    ON initiative_member TO :"storage_role";
GRANT DELETE ON "SharePermission", entity_properties TO :"storage_role";

-- The shared Soup ID loader plans a Database row branch even for an
-- initiative-only batch. It needs these columns but no row or form writes.
GRANT SELECT (id, table_id, created_at, updated_at, position, created_by)
    ON database_rows TO :"storage_role";
GRANT SELECT (id, database_id) ON database_tables TO :"storage_role";
GRANT SELECT (database_id, responses_visible, trashed_at, id) ON forms TO :"storage_role";

-- Project deletion retires an existing binding. It does not provision a
-- description or read or write any private room content.
GRANT SELECT (id, deleted_at), UPDATE (deleted_at, updated_at)
    ON collab_surfaces TO :"storage_role";

-- Saved view sharing checks the viewer's and owner's current team membership.
GRANT SELECT (name, slug, owner_id, auto_join_domain, enterprise,
              allow_non_admin_invites, language) ON team TO :"storage_role";
GRANT SELECT (plan) ON team_user TO :"storage_role";
GRANT SELECT (team_id) ON team_crm_settings TO :"storage_role";
GRANT SELECT (id, user_id, name, config, created_at, updated_at, revision, shared_team_id, appearance),
      INSERT (id, user_id, name, config, created_at, updated_at, shared_team_id, appearance),
      UPDATE (name, config, shared_team_id, revision, updated_at, appearance), DELETE
    ON saved_view TO :"storage_role";
GRANT SELECT (user_id, saved_view_id, position),
      INSERT (user_id, saved_view_id, position), UPDATE (position), DELETE
    ON saved_view_position TO :"storage_role";
GRANT SELECT (id), INSERT (id) ON saved_view_tombstone TO :"storage_role";
COMMIT;
