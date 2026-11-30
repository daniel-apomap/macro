-- Apply after ../grants.sql as the MacroDB migration owner.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Upstream replaces the required fields for one stage in a transaction.
GRANT INSERT, DELETE ON crm_pipeline_stage_requirements TO :"storage_role";
COMMIT;
