-- Apply in MacroDB as its migration owner, after ../crm-records/grants.sql.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT UPDATE (hidden, email_sync) ON crm_companies TO :"storage_role";
GRANT UPDATE (hidden) ON crm_contacts TO :"storage_role";

-- The upstream exclusion guard locks membership and live primary mailbox
-- metadata, even if no mailbox is linked. These UPDATE grants permit the
-- row locks only in the admitted workflow; the route does not write them.
GRANT UPDATE (seat_included) ON team_user TO :"storage_role";
GRANT SELECT (deleting_at, disconnect_requested_at),
      UPDATE (updated_at) ON email_links TO :"storage_role";

-- Keep the upstream archive transaction intact. It invalidates count previews
-- and records matching-source changes only for existing rule references.
-- This does not allow rule edits, consent changes, or consuming outbox work.
GRANT SELECT (team_id, request_hash, status), UPDATE (status)
    ON crm_email_policy_previews TO :"storage_role";
GRANT SELECT (team_id, company_id) ON crm_email_rule_companies TO :"storage_role";
GRANT SELECT (team_id, user_id, revision, contact_id) ON crm_email_rule_contacts TO :"storage_role";
GRANT SELECT (event_id), INSERT (event_id, team_id, source_kind, source_id, traceparent)
    ON crm_email_policy_source_events TO :"storage_role";
COMMIT;
