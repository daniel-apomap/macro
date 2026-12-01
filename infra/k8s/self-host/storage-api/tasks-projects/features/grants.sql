-- Apply as the MacroDB owner after runtime, sync, Tasks/Projects and the
-- authenticated data-workflow grants.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Only template metadata and content may be changed after creation.
GRANT SELECT (id, user_id, team_id, creator_id, name, configuration, revision,
              created_at, updated_at),
      INSERT (id, user_id, team_id, creator_id, name, configuration),
      UPDATE (name, configuration, revision, updated_at), DELETE
    ON task_template TO :"storage_role";

-- Initiative and saved-view appearance grants already come from
-- Tasks/Projects. Keep the extra writes to the three appearance columns.
GRANT UPDATE (appearance) ON "Document", forms, database_entities
    TO :"storage_role";

-- Payloads are filtered by the Activity services, never returned as a raw
-- activity_events row. The base role already inserts committed events.
GRANT SELECT (subject_id, action_payload, agent_verb) ON activity_events
    TO :"storage_role";
-- Team Activity checks the channel or live direct grant for call events.
GRANT SELECT (channel_id) ON call_entities TO :"storage_role";
GRANT SELECT (granted_from_project_id) ON entity_access TO :"storage_role";

-- Tag promotion moves an existing option between authorized sets. The
-- workflow grants already cover reads, option creation and collision cleanup.
GRANT UPDATE (property_definition_id) ON property_options TO :"storage_role";
COMMIT;
