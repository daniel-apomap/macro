-- Apply in MacroDB as its migration owner, after ../runtime/grants.sql.
-- Pass -v storage_role=<the same dedicated workspace-storage login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The storage engine takes row locks even when it doesn't update the resource
-- itself. PostgreSQL requires UPDATE on at least one column to take those locks.
GRANT SELECT, INSERT, DELETE, UPDATE (id) ON databases TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (updated_at) ON database_entities TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (name, position, version) ON database_tables TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (display_name, property_definition_id, position, config, infer_type, nullable)
    ON database_columns TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (position, updated_at, updated_by) ON database_rows TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (name, position, query, layout, updated_at) ON database_views TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (lane, position) ON database_view_positions TO :"storage_role";
GRANT SELECT, INSERT, DELETE ON database_column_protections TO :"storage_role";
GRANT SELECT, INSERT, DELETE ON database_changes TO :"storage_role";
GRANT SELECT, INSERT ON database_change_columns, database_change_rows TO :"storage_role";
GRANT USAGE ON SEQUENCE database_changes_id_seq TO :"storage_role";

-- The existing typed cell writer and column cleanup triggers use the shared
-- property tables. DSS, not the PostgreSQL login, scopes this DML to the
-- authorized database and the rows and columns in the batch.
GRANT INSERT, DELETE, UPDATE (id) ON property_definitions TO :"storage_role";
GRANT SELECT, INSERT, DELETE, UPDATE (display_order, string_value, number_value, color, updated_at)
    ON property_options TO :"storage_role";
GRANT INSERT, DELETE, UPDATE ("values", updated_at) ON entity_properties TO :"storage_role";

-- Pipeline unsharing and database/form cleanup remove existing grants. Core
-- entity and source-item writes and the entity_access sequence come from the
-- base role.
GRANT DELETE ON entity_access TO :"storage_role";

-- DatabaseViewRows hydrates its selected row IDs through Soup. The loader
-- also plans the empty-initiative branch for row-only requests.
GRANT SELECT (name, appearance, created_at, updated_at) ON initiative TO :"storage_role";

-- Forms write responses through the database engine. Keep the participation
-- receipts separate from the answer ledger, as in the upstream schema.
GRANT SELECT, INSERT,
      UPDATE (description, confirmation_message, audience, status, closes_at, tally_visible,
              logo_file_id, cover_file_id, accent_color, responses_visible, anonymous, updated_at)
    ON forms TO :"storage_role";
GRANT SELECT, INSERT ON form_sections, form_questions, form_submission_receipts TO :"storage_role";
GRANT SELECT, INSERT, UPDATE (row_id, status, stopped_at_section, submitted_at, updated_at)
    ON form_responses TO :"storage_role";

-- CRM pipeline create/read/edit does not need mailbox or contribution rights.
-- A pipeline's backing storage has no database app entity or database grant.
GRANT SELECT, INSERT, UPDATE (name, trashed_at, updated_at) ON crm_pipeline_entities TO :"storage_role";
GRANT SELECT ON crm_pipeline_stage_requirements TO :"storage_role";
COMMIT;
