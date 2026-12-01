-- Inspect own policy, read own history and withdraw an existing grant.
-- Apply after the base and CRM archive grants. Do not grant the worker's
-- progress/checkpoint writes or access to mailbox messages.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT SELECT (grant_id, grant_generation) ON email_links TO :"storage_role";
-- The canonical observation includes the row's transaction identity.
GRANT SELECT (team_id, user_id, link_id, enabled, selected_enabled, mode,
              active_rule_revision, policy_version, consent_incarnation, xmin),
      UPDATE (enabled, selected_enabled) ON crm_email_consent TO :"storage_role";
GRANT SELECT (team_id, user_id, revision, link_id, definition, created_at)
    ON crm_email_rule_revisions TO :"storage_role";
GRANT SELECT (team_id, user_id, event_id, link_id, consent_incarnation, policy_version,
              action, actor_kind, agent_id, agent_session_id, previous_revision,
              next_revision, details, created_at),
      INSERT (team_id, user_id, event_id, link_id, consent_incarnation, policy_version,
              action, actor_kind, agent_id, agent_session_id, previous_revision,
              next_revision, details) ON crm_email_policy_audit TO :"storage_role";
GRANT SELECT (team_id, user_id, consent_incarnation, request_id, expected_policy_version,
              policy_version, request_hash, outcome),
      INSERT (team_id, user_id, consent_incarnation, request_id, link_id,
              expected_policy_version, policy_version, request_hash, outcome)
    ON crm_email_policy_idempotency TO :"storage_role";
GRANT SELECT (team_id, user_id), DELETE
    ON crm_email_backfill_outbox, crm_email_policy_work TO :"storage_role";
COMMIT;
