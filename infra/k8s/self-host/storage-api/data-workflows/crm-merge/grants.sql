-- Company merges only. Apply after gate-grants.sql and the installed base,
-- CRM records/archive, Tasks/Projects and database storage grants.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

GRANT SELECT (id, team_id, user_id, request_key, request_fingerprint, result),
      INSERT (id, team_id, user_id, record_type, request_key, request_fingerprint,
              survivor_id, source_ids, result),
      UPDATE (result) ON crm_merges TO :"storage_role";
GRANT INSERT (merge_id, seq, owner, table_name, row_key, previous)
    ON crm_merge_changes TO :"storage_role";
GRANT UPDATE (manually_created, first_interaction, last_interaction, updated_at)
    ON crm_companies TO :"storage_role";
GRANT UPDATE (company_id, updated_at) ON crm_contacts TO :"storage_role";
GRANT UPDATE (company_id, created_at) ON crm_domains TO :"storage_role";
GRANT SELECT (merge_id), INSERT (retired_id, company_id, merge_id),
      UPDATE (company_id) ON crm_company_aliases TO :"storage_role";
GRANT INSERT (team_id, domain) ON crm_blocked_domains TO :"storage_role";

-- Existing database storage and Saved Views ACLs cover cell writes and list
-- rewrites. The remaining cross-entity moves touch only reference columns.
GRANT UPDATE (entity_id) ON entity_properties TO :"storage_role";
GRANT UPDATE (parent_entity_id) ON comms_messages TO :"storage_role";
GRANT SELECT (parent_entity_type, parent_entity_id), UPDATE (parent_entity_id)
    ON comms_message_threads TO :"storage_role";
GRANT SELECT (id), UPDATE (entity_id) ON comms_entity_mentions TO :"storage_role";
GRANT SELECT (updated_at), INSERT (created_at) ON favorite TO :"storage_role";

-- A merge can revise saved selectors that name a retired company. It does
-- not enable contribution, link a mailbox, or queue new history scans.
GRANT SELECT (team_id, user_id, active_rule_revision, link_id, consent_incarnation, policy_version),
      UPDATE (active_rule_revision, updated_at) ON crm_email_consent TO :"storage_role";
GRANT SELECT (team_id, user_id, revision, definition),
      INSERT (team_id, user_id, revision, link_id, schema_version, definition)
    ON crm_email_rule_revisions TO :"storage_role";
GRANT SELECT (user_id, revision) ON crm_email_rule_companies TO :"storage_role";
GRANT INSERT (team_id, user_id, revision, company_id) ON crm_email_rule_companies TO :"storage_role";
GRANT INSERT (team_id, user_id, revision, contact_id) ON crm_email_rule_contacts TO :"storage_role";
GRANT INSERT (team_id, user_id, revision, thread_id) ON crm_email_rule_threads TO :"storage_role";
GRANT INSERT (team_id, user_id, revision, address) ON crm_email_rule_addresses TO :"storage_role";
GRANT INSERT (team_id, user_id, revision, domain) ON crm_email_rule_domains TO :"storage_role";
GRANT INSERT (team_id, user_id, event_id, link_id, consent_incarnation, policy_version,
              action, actor_kind, previous_revision, next_revision, details)
    ON crm_email_policy_audit TO :"storage_role";
COMMIT;
