-- Grants the flag read only; this does not enable CRM merge routes or DML.
-- Apply as the MacroDB owner: psql -X -v storage_role=<DSS> -f gate-grants.sql
\set ON_ERROR_STOP on
BEGIN;
GRANT USAGE ON SCHEMA workspace_crm TO :"storage_role";
GRANT SELECT ON workspace_crm.merge_gate TO :"storage_role";
COMMIT;
