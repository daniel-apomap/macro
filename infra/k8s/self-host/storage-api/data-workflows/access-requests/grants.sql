-- Apply after the Database sharing and private notification grants as the
-- MacroDB owner. The existing dispatcher processes every pending event.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;
\set service_login :storage_role
\ir ../../../notifications/check-login.sql

GRANT INSERT (id, entity_type, entity_id, requester_id, requested_level,
              status, revision, created_at, updated_at, resolved_at, granted_level,
              retry_after, requested_by_agent),
      UPDATE (requested_level, status, revision, created_at, updated_at, resolved_at,
              granted_level, retry_after, requested_by_agent)
    ON entity_access_request TO :"storage_role";
GRANT INSERT (id, request_id, payload),
      SELECT (id, request_id, payload, created_at, available_at, delivered_at),
      UPDATE (available_at, delivered_at)
    ON entity_access_request_event TO :"storage_role";
COMMIT;
